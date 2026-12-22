# 🛡️ PII-Shield: Local PII Detection, Redaction & Re-hydration

A privacy-first web app that detects PII with a **hybrid pipeline (bert-base-NER + regex rules)**, replaces it with
stable tokens, and can **re-hydrate** the original values afterwards. Everything runs locally. After a one-time model
download there are **zero external API calls**.

## ✨ Features

- **Hybrid detection, 9 entity categories**
  - Regex layer: `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, `CREDIT_CARD` (Luhn-validated), `IP_ADDRESS`
  - bert-base-NER layer: `PERSON`, `LOCATION`, `ORGANIZATION`
  - Overlapping matches are resolved so regex hits take priority over NER hits.
- **Reversible token mapping:** each unique value gets a stable token (`[PERSON_1]`, `[EMAIL_2]`). The same value always
  maps to the same token. The token -> original map lives in an in-memory vault (30 min TTL, never written to disk or DB)
  and `POST /api/rehydrate` restores the text, including text an LLM wrote that only ever saw the tokens.
- **Low latency:** int8-quantised ONNX model, singleton loading, start-up warm-up, and chunking so long text never
  exceeds BERT's 512-token window. Every response includes `metrics` (regex / NER / total ms); `npm run benchmark`
  reports p50/p95 and checks the 200 ms target.
- **Local-only:** model loaded from `./models` with remote fetching disabled at runtime.
- **Privacy-safe audit log:** MongoDB (optional) stores only the *redacted* text, entity counts and latency, never raw PII.
- **File redaction:** upload `.txt` files (temp files are always deleted).

## 🚀 Run it

```bash
npm install
npm run download-model     # one-time: caches Xenova/bert-base-NER into ./models
npm start                  # http://localhost:3000 (MongoDB optional)

cd pii-client && npm install && npm start
```

```bash
npm test                   # unit tests (regex layer, token mapping, re-hydration)
npm run benchmark          # latency on your machine (p50 / p95 vs 200 ms target)
```

## 🔌 API

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/scrub` | `{ text }` -> `{ scrubbedText, sessionId, entities, metrics }` |
| POST | `/api/rehydrate` | `{ sessionId, text }` -> `{ restoredText }` |
| POST | `/api/chat` | Legacy redaction endpoint (same payload plus `message`) |
| POST | `/api/upload` | Redact an uploaded `.txt` file |
| GET | `/api/logs` | Last 10 audit entries (redacted only) |

## ⚙️ Config (env vars)

`NER_DTYPE` (default `q8`), `NER_MIN_SCORE` (default `0.8`), `NER_MODEL_DIR`, `MONGO_URI`, `PORT`.

## 🛠️ Tech Stack

React, Node.js/Express, MongoDB (optional), Transformers.js (ONNX Runtime), bert-base-NER.
