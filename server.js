import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import multer from 'multer';
import fs from 'fs';
import crypto from 'crypto';
import { scrubText, rehydrate, warmUp } from './scrubber.js';

const PORT = process.env.PORT || 3000;
const MONGO_URI = process.env.MONGO_URI || 'mongodb://127.0.0.1:27017/piishield';
const VAULT_TTL_MS = 30 * 60 * 1000;

const app = express();
app.use(express.json({ limit: '2mb' }));
app.use(cors());

/* ------------------------------------------------------------------ */
/* Token vault: token -> original value, kept in process memory only.  */
/* It never touches disk or the database, and expires after 30 min.    */
/* ------------------------------------------------------------------ */
const vault = new Map();

const vaultPut = (piiMap) => {
    const sessionId = crypto.randomUUID();
    vault.set(sessionId, { piiMap, expires: Date.now() + VAULT_TTL_MS });
    return sessionId;
};
const vaultGet = (sessionId) => {
    const entry = vault.get(sessionId);
    if (!entry) return null;
    if (entry.expires < Date.now()) { vault.delete(sessionId); return null; }
    return entry.piiMap;
};
setInterval(() => {
    const now = Date.now();
    for (const [id, e] of vault) if (e.expires < now) vault.delete(id);
}, 60 * 1000).unref();

/* ------------------------------------------------------------------ */
/* Audit log: stores ONLY the redacted text + stats, never raw PII.    */
/* ------------------------------------------------------------------ */
const auditSchema = new mongoose.Schema({
    scrubbed: String,
    entities: { type: Object, default: {} },
    latencyMs: Number,
    source: String,
    timestamp: { type: Date, default: Date.now },
});
const AuditLog = mongoose.model('AuditLog', auditSchema);

const audit = async (result, source) => {
    if (mongoose.connection.readyState !== 1) return; // Mongo is optional
    try {
        await AuditLog.create({
            scrubbed: result.scrubbedText.slice(0, 2000),
            entities: result.entities,
            latencyMs: result.metrics.totalMs,
            source,
        });
    } catch (e) {
        console.error('Audit log failed:', e.message);
    }
};

const respond = (result, source) => ({
    scrubbedText: result.scrubbedText,
    sessionId: vaultPut(result.piiMap),
    entities: result.entities,
    metrics: result.metrics,
    source,
});

/* ------------------------------------------------------------------ */
/* Routes                                                              */
/* ------------------------------------------------------------------ */

// Core endpoint: redact text, keep the token map in the local vault.
app.post('/api/scrub', async (req, res, next) => {
    try {
        const { text } = req.body || {};
        if (typeof text !== 'string' || !text.trim()) return res.status(400).json({ error: 'text is required' });
        const result = await scrubText(text);
        await audit(result, 'text');
        res.json(respond(result, 'text'));
    } catch (err) { next(err); }
});

// Re-hydration: put the original values back into any text containing the tokens.
app.post('/api/rehydrate', (req, res) => {
    const { sessionId, text } = req.body || {};
    const piiMap = vaultGet(sessionId);
    if (!piiMap) return res.status(404).json({ error: 'Session expired or not found' });
    if (typeof text !== 'string') return res.status(400).json({ error: 'text is required' });
    res.json({ restoredText: rehydrate(text, piiMap) });
});

// Backwards compatible with the original client.
app.post('/api/chat', async (req, res, next) => {
    try {
        const message = req.body?.message;
        if (typeof message !== 'string' || !message.trim()) return res.status(400).json({ error: 'message is required' });
        const result = await scrubText(message);
        await audit(result, 'chat');
        const body = respond(result, 'chat');
        res.json({ status: 'Success', dataReceived: body.scrubbedText, ...body });
    } catch (err) { next(err); }
});

const upload = multer({ dest: 'uploads/', limits: { fileSize: 2 * 1024 * 1024 } });

app.post('/api/upload', upload.single('file'), async (req, res) => {
    const filePath = req.file?.path;
    try {
        if (!req.file) return res.status(400).send('No file uploaded.');
        const content = fs.readFileSync(filePath, 'utf-8');
        const result = await scrubText(content);
        await audit(result, 'file');
        res.json({
            fileName: req.file.originalname,
            scrubbedContent: result.scrubbedText,
            ...respond(result, 'file'),
        });
    } catch (err) {
        console.error(err);
        res.status(500).send('Processing failed.');
    } finally {
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath); // never leave user files on disk
    }
});

app.get('/api/logs', async (req, res) => {
    try {
        if (mongoose.connection.readyState !== 1) return res.json([]);
        res.json(await AuditLog.find().sort({ timestamp: -1 }).limit(10));
    } catch {
        res.status(500).json({ error: 'Failed to fetch logs' });
    }
});

app.get('/api/health', (req, res) => res.json({ ok: true, mongo: mongoose.connection.readyState === 1 }));

app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
    console.error(err);
    res.status(500).json({ error: err.message || 'Internal error' });
});

/* ------------------------------------------------------------------ */

mongoose.connect(MONGO_URI, { serverSelectionTimeoutMS: 3000 })
    .then(() => console.log('MongoDB connected'))
    .catch((err) => console.log('MongoDB unavailable, audit logging disabled:', err.message));

app.listen(PORT, async () => {
    console.log(`Shield active on http://localhost:${PORT}`);
    try { await warmUp(); console.log('NER model warmed up (local, no network).'); }
    catch (e) { console.error(e.message); }
});
