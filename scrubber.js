/**
 * PII-Shield scrubbing engine
 * ---------------------------------------------------------------
 * Hybrid pipeline:
 *   1. Regex layer  -> structured PII (EMAIL, PHONE, AADHAAR, PAN, CREDIT_CARD, IP_ADDRESS)
 *   2. bert-base-NER -> contextual PII (PERSON, LOCATION, ORGANIZATION), run locally via ONNX
 *   3. Span resolver -> merges both layers, regex wins on overlap
 *   4. Token mapper  -> every unique value gets a stable token ([PERSON_1]) and the
 *                       token -> original map is returned so text can be re-hydrated.
 *
 * Privacy: the model runs in-process (Transformers.js / ONNX Runtime). After the one-time
 * `npm run download-model`, remote model fetching is disabled, so there are zero external
 * API calls while processing PII.
 */

import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const MODEL_ID = process.env.NER_MODEL || 'Xenova/bert-base-NER';
const MODEL_DTYPE = process.env.NER_DTYPE || 'q8'; // int8-quantised ONNX = much faster on CPU
const MODEL_DIR = process.env.NER_MODEL_DIR || path.join(__dirname, 'models');
const ALLOW_REMOTE = process.env.ALLOW_REMOTE_MODELS === 'true'; // only true during download
const MIN_NER_SCORE = Number(process.env.NER_MIN_SCORE || 0.7);
const CHUNK_CHARS = 1200; // keeps every chunk under BERT's 512-token window

/* ------------------------------------------------------------------ */
/* Model loading (singleton, local-only)                               */
/* ------------------------------------------------------------------ */

let nerPipeline = null;
let nerLoading = null;
let nerOverride = null; // lets tests / benchmarks inject a runner

export const setNerRunner = (fn) => { nerOverride = fn; };

async function getPipeline() {
    if (nerPipeline) return nerPipeline;
    if (!nerLoading) {
        nerLoading = (async () => {
            const { pipeline, env } = await import('@huggingface/transformers');
            env.localModelPath = MODEL_DIR;
            env.cacheDir = MODEL_DIR;
            env.allowLocalModels = true;
            env.allowRemoteModels = ALLOW_REMOTE; // false => never touches the network
            console.log(`Loading ${MODEL_ID} (${MODEL_DTYPE}) from ${MODEL_DIR} ...`);
            nerPipeline = await pipeline('token-classification', MODEL_ID, { dtype: MODEL_DTYPE });
            return nerPipeline;
        })().catch((err) => {
            nerLoading = null;
            throw new Error(
                `NER model unavailable (${err.message}). Run "npm run download-model" once to cache it locally.`
            );
        });
    }
    return nerLoading;
}

/** Load the model and run one dummy inference so the first real request is fast. */
export const warmUp = async () => {
    if (nerOverride) return;
    const model = await getPipeline();
    await model('Warm up with John Smith in London.');
};

/* ------------------------------------------------------------------ */
/* Layer 1: regex rules                                                */
/* ------------------------------------------------------------------ */

const luhnValid = (digits) => {
    let sum = 0;
    let alt = false;
    for (let i = digits.length - 1; i >= 0; i--) {
        let n = Number(digits[i]);
        if (alt) { n *= 2; if (n > 9) n -= 9; }
        sum += n;
        alt = !alt;
    }
    return sum % 10 === 0;
};

// Order = priority. Earlier rules claim a span first.
const REGEX_RULES = [
    { type: 'EMAIL', re: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g },
    {
        type: 'CREDIT_CARD',
        re: /\b(?:\d[ -]?){13,19}\b/g,
        validate: (m) => {
            const d = m.replace(/[ -]/g, '');
            return d.length >= 13 && d.length <= 19 && luhnValid(d);
        },
    },
    { type: 'AADHAAR', re: /\b[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}\b/g },
    { type: 'PAN', re: /\b[A-Z]{5}\d{4}[A-Z]\b/g },
    { type: 'IP_ADDRESS', re: /\b(?:(?:25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|1?\d?\d)\b/g },
    { type: 'PHONE', re: /(?:\+\d{1,3}[\s-]?)?\b\d{10}\b/g },
    { type: 'PHONE', re: /(?:\+\d{1,3}[\s-]?)?\(?\b\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/g },
];

const overlaps = (spans, start, end) => spans.some((s) => start < s.end && end > s.start);

function regexSpans(text) {
    const spans = [];
    for (const rule of REGEX_RULES) {
        rule.re.lastIndex = 0;
        let m;
        while ((m = rule.re.exec(text)) !== null) {
            const start = m.index;
            const end = start + m[0].length;
            if (rule.validate && !rule.validate(m[0])) continue;
            if (overlaps(spans, start, end)) continue;
            spans.push({ start, end, type: rule.type, value: m[0], source: 'regex' });
        }
    }
    return spans;
}

/* ------------------------------------------------------------------ */
/* Layer 2: bert-base-NER                                              */
/* ------------------------------------------------------------------ */

const NER_LABELS = { PER: 'PERSON', LOC: 'LOCATION', ORG: 'ORGANIZATION' }; // MISC is ignored
const SPECIAL = new Set(['[CLS]', '[SEP]', '[PAD]', '[UNK]']);
const isWordChar = (c) => c !== undefined && /\w/.test(c);

/** Split text into <= CHUNK_CHARS pieces (keeping offsets) so each fits BERT's 512-token window. */
export const chunkText = (text) => {
    const chunks = [];
    let pos = 0;
    while (pos < text.length) {
        let end = Math.min(pos + CHUNK_CHARS, text.length);
        if (end < text.length) {
            const window = text.slice(pos, end);
            const cut = Math.max(window.lastIndexOf('\n'), window.lastIndexOf('. '), window.lastIndexOf('? '), window.lastIndexOf('! '));
            if (cut > CHUNK_CHARS / 2) end = pos + cut + 1;
        }
        chunks.push({ text: text.slice(pos, end), offset: pos });
        pos = end;
    }
    return chunks;
};

/**
 * Turn raw token predictions into character spans.
 * 1. Align every word-piece back to its exact position in the text (the pipeline gives no offsets).
 * 2. Keep tokens that are confidently PER/ORG/LOC and merge neighbours of the same type.
 * 3. Expand each span to whole words, so a weak first piece ("Ar" of "Arjun") can't leave a leak
 *    and a stray fragment ("In" of "Infosys") can never match some other word.
 */
export function tokensToSpans(chunk, tokens) {
    const sorted = [...tokens].sort((a, b) => a.index - b.index);
    let cursor = 0;
    const aligned = [];
    for (const t of sorted) {
        const piece = String(t.word).replace(/^##/, '');
        if (!piece || SPECIAL.has(piece)) continue;
        const at = chunk.indexOf(piece, cursor);
        if (at === -1 || at - cursor > 40) continue; // unalignable token (e.g. [UNK]); skip safely
        const [prefix, label] = String(t.entity).split('-');
        aligned.push({
            start: at, end: at + piece.length,
            type: NER_LABELS[label] || null, begins: prefix === 'B', score: t.score,
        });
        cursor = at + piece.length;
    }

    const spans = [];
    let cur = null;
    for (const t of aligned) {
        if (!t.type || t.score < MIN_NER_SCORE) { cur = null; continue; }
        const gap = cur ? chunk.slice(cur.end, t.start) : null;
        const joins = cur && cur.type === t.type && /^\s*$/.test(gap) && (gap === '' || !t.begins);
        if (joins) cur.end = t.end;
        else { cur = { start: t.start, end: t.end, type: t.type }; spans.push(cur); }
    }

    for (const sp of spans) { // expand to whole words
        while (sp.start > 0 && isWordChar(chunk[sp.start - 1])) sp.start--;
        while (sp.end < chunk.length && isWordChar(chunk[sp.end])) sp.end++;
    }
    // Merge same-type neighbours separated only by whitespace ("Arjun" + "Mehta" -> one PERSON).
    const merged = [];
    for (const sp of spans.sort((a, b) => a.start - b.start)) {
        const prev = merged[merged.length - 1];
        if (prev && prev.type === sp.type && sp.start >= prev.end && /^[ \t]*$/.test(chunk.slice(prev.end, sp.start))) {
            prev.end = Math.max(prev.end, sp.end);
        } else if (prev && sp.start < prev.end) {
            prev.end = Math.max(prev.end, sp.end); // overlapping after expansion
        } else {
            merged.push({ ...sp });
        }
    }
    return merged.filter((sp) => chunk.slice(sp.start, sp.end).replace(/\W/g, '').length > 1);
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

async function nerSpans(text, regexClaimed) {
    const run = nerOverride || (await getPipeline());
    const found = new Map(); // value|type -> {type, value}
    const candidates = [];

    for (const chunk of chunkText(text)) {
        const tokens = await run(chunk.text, { ignore_labels: [] }); // keep 'O' tokens so alignment is exact
        if (process.env.NER_DEBUG) {
            console.log('NER tokens:', tokens.map((t) => `${t.word}:${t.entity}:${(+t.score).toFixed(2)}`).join(' '));
        }
        for (const sp of tokensToSpans(chunk.text, tokens)) {
            const start = sp.start + chunk.offset;
            const end = sp.end + chunk.offset;
            const value = text.slice(start, end);
            candidates.push({ start, end, type: sp.type, value, source: 'ner' });
            found.set(`${sp.type}|${value}`, { type: sp.type, value });
        }
    }

    // Catch other mentions of an entity the model already found ("Arjun ... Arjun again").
    // Case-sensitive, whole-word, 3+ chars, so it can never hit unrelated words.
    for (const g of found.values()) {
        if (g.value.length < 3) continue;
        const re = new RegExp(`(?<!\\w)${escapeRe(g.value)}(?!\\w)`, 'g');
        let m;
        while ((m = re.exec(text)) !== null) {
            candidates.push({ start: m.index, end: m.index + m[0].length, type: g.type, value: m[0], source: 'ner' });
        }
    }

    const spans = [];
    for (const c of candidates.sort((a, b) => (b.end - b.start) - (a.end - a.start))) { // longest first
        if (overlaps(regexClaimed, c.start, c.end) || overlaps(spans, c.start, c.end)) continue;
        spans.push(c);
    }
    return spans;
}

/* ------------------------------------------------------------------ */
/* Layer 3: token mapping + public API                                 */
/* ------------------------------------------------------------------ */

const normalise = (type, value) => `${type}|${value.toLowerCase().replace(/\s+/g, ' ').trim()}`;

/**
 * @returns {{
 *   scrubbedText: string,
 *   piiMap: Record<string,string>,     token -> original value (for re-hydration)
 *   entities: Record<string,number>,   count of unique values per category
 *   metrics: { regexMs:number, nerMs:number, totalMs:number }
 * }}
 */
export const scrubText = async (text) => {
    const t0 = performance.now();
    if (!text || typeof text !== 'string') {
        return { scrubbedText: '', piiMap: {}, entities: {}, metrics: { regexMs: 0, nerMs: 0, totalMs: 0 } };
    }

    const rx = regexSpans(text);
    const t1 = performance.now();
    const ner = await nerSpans(text, rx);
    const t2 = performance.now();

    const spans = [...rx, ...ner].sort((a, b) => a.start - b.start);

    const valueToToken = new Map();
    const counters = {};
    const piiMap = {};
    let out = '';
    let cursor = 0;

    for (const s of spans) {
        const key = normalise(s.type, s.value);
        let token = valueToToken.get(key);
        if (!token) {
            counters[s.type] = (counters[s.type] || 0) + 1;
            token = `[${s.type}_${counters[s.type]}]`;
            valueToToken.set(key, token);
            piiMap[token] = s.value;
        }
        out += text.slice(cursor, s.start) + token;
        cursor = s.end;
    }
    out += text.slice(cursor);

    return {
        scrubbedText: out,
        piiMap,
        entities: counters,
        metrics: {
            regexMs: +(t1 - t0).toFixed(2),
            nerMs: +(t2 - t1).toFixed(2),
            totalMs: +(performance.now() - t0).toFixed(2),
        },
    };
};

/**
 * Re-hydrate: swap tokens back to the original values using the saved map.
 * Works on any text containing the tokens (e.g. a reply written by an LLM
 * that only ever saw the scrubbed prompt). Unknown tokens are left untouched.
 */
export const rehydrate = (text, piiMap) => {
    if (!text || typeof text !== 'string') return '';
    return text.replace(/\[[A-Z_]+_\d+\]/g, (tok) =>
        Object.prototype.hasOwnProperty.call(piiMap, tok) ? piiMap[tok] : tok
    );
};
