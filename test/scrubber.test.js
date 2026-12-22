import test from 'node:test';
import assert from 'node:assert/strict';
import { scrubText, rehydrate, setNerRunner } from '../scrubber.js';

/**
 * Fake bert-base-NER: tokenises like BERT (entity words become word pieces, e.g. Ar + ##jun),
 * returns 'O' tokens and [CLS]/[SEP] too, exactly like the real pipeline with ignore_labels: [].
 * `labels` maps a word -> [label, firstPieceScore, otherPiecesScore].
 */
const fakeNer = (labels) => async (text) => {
    const out = [{ word: '[CLS]', entity: 'O', score: 1, index: 0 }];
    let i = 1;
    for (const w of text.match(/\w+|[^\w\s]/g) || []) {
        const l = labels[w];
        if (l && w.length > 3) {
            out.push({ word: w.slice(0, 2), entity: `B-${l[0]}`, score: l[1], index: i++ });
            out.push({ word: `##${w.slice(2)}`, entity: `I-${l[0]}`, score: l[2], index: i++ });
        } else {
            out.push({ word: w, entity: l ? `B-${l[0]}` : 'O', score: l ? l[1] : 0.99, index: i++ });
        }
    }
    out.push({ word: '[SEP]', entity: 'O', score: 1, index: i });
    return out;
};

test('regression: weak first word-piece must not leak part of a name or redact "in"', async () => {
    // "Ar" scores low (0.55) and "In" of Infosys scores low (0.6): this is what broke before.
    setNerRunner(fakeNer({
        Arjun: ['PER', 0.55, 0.9], Mehta: ['PER', 0.99, 0.99],
        Infosys: ['ORG', 0.6, 0.95], Pune: ['LOC', 0.99, 0.99],
    }));
    const r = await scrubText('Hi, I am Arjun Mehta from Infosys in Pune. Email arjun@gmail.com, phone 9876543210.');
    assert.equal(
        r.scrubbedText,
        'Hi, I am [PERSON_1] from [ORGANIZATION_1] in [LOCATION_1]. Email [EMAIL_1], phone [PHONE_1].'
    );
});

const input = 'Arjun from Infosys in Pune: arjun@x.com, 9876543210, PAN ABCDE1234F, ' +
    'Aadhaar 4521 7896 1234, card 4111 1111 1111 1111, ip 10.0.0.7. Arjun again.';
const labels = { Arjun: ['PER', 0.99, 0.99], Pune: ['LOC', 0.99, 0.99], Infosys: ['ORG', 0.99, 0.99] };

test('detects 9 categories', async () => {
    setNerRunner(fakeNer(labels));
    const r = await scrubText(input);
    for (const k of ['PERSON', 'LOCATION', 'ORGANIZATION', 'EMAIL', 'PHONE', 'PAN', 'AADHAAR', 'CREDIT_CARD', 'IP_ADDRESS'])
        assert.ok(r.entities[k], `missing ${k}`);
    assert.ok(!/Arjun|Pune|Infosys|9876543210|4111/.test(r.scrubbedText));
});

test('same value gets same token', async () => {
    setNerRunner(fakeNer(labels));
    const r = await scrubText(input);
    assert.equal((r.scrubbedText.match(/\[PERSON_1\]/g) || []).length, 2);
});

test('rehydration restores the original text exactly', async () => {
    setNerRunner(fakeNer(labels));
    const r = await scrubText(input);
    assert.equal(rehydrate(r.scrubbedText, r.piiMap), input);
});

test('rehydrates tokens inside an LLM-style reply', async () => {
    setNerRunner(fakeNer(labels));
    const r = await scrubText(input);
    const reply = `Sure, I will email [EMAIL_1] and greet [PERSON_1]. Unknown [PERSON_9] stays.`;
    assert.equal(rehydrate(reply, r.piiMap), 'Sure, I will email arjun@x.com and greet Arjun. Unknown [PERSON_9] stays.');
});

test('invalid card numbers (fail Luhn) are not treated as cards', async () => {
    setNerRunner(fakeNer({}));
    const r = await scrubText('order 1234 5678 9012 3456 ok');
    assert.ok(!r.entities.CREDIT_CARD);
});

test('long text is chunked and offsets stay correct', async () => {
    setNerRunner(fakeNer({ Priya: ['PER', 0.99, 0.99] }));
    const filler = 'This is a filler sentence with nothing sensitive. '.repeat(60);
    const text = `${filler}Priya called. ${filler}Priya again.`;
    const r = await scrubText(text);
    assert.equal((r.scrubbedText.match(/\[PERSON_1\]/g) || []).length, 2);
    assert.equal(rehydrate(r.scrubbedText, r.piiMap), text);
});
