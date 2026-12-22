# PII-Shield

Local-first PII detection, redaction and reversible re-hydration. A hybrid pipeline (`bert-base-NER` + regex rules) replaces sensitive values with stable tokens and can restore them on demand. Detection runs on your machine, with no external API calls after a one-time model download.

```text
Input   Hi, I am Arjun Mehta from Infosys in Pune. Email arjun@gmail.com, phone 9876543210.
Output  Hi, I am [PERSON_1] from [ORGANIZATION_1] in [LOCATION_1]. Email [EMAIL_1], phone [PHONE_1].
```

## Features

- **Hybrid detection, 9 entity types:** regex for `EMAIL`, `PHONE`, `AADHAAR`, `PAN`, `CREDIT_CARD` (Luhn-checked), `IP_ADDRESS`; `bert-base-NER` for `PERSON`, `LOCATION`, `ORGANIZATION`.
- **Reversible token mapping:** the same value always gets the same token (`[PERSON_1]`). Token maps live in an in-memory vault (30 min TTL, never written to disk), and `/api/rehydrate` restores the original text.
- **Local-only inference:** the model runs in-process via Transformers.js (ONNX). Remote model loading is disabled at runtime.
- **Low latency:** quantised model, start-up warm-up, chunking for long text, and per-request timing metrics.
- **Privacy-safe audit log:** optional MongoDB log stores only redacted text, entity counts and latency.
- **React UI:** text and `.txt` file redaction, entity chips, one-click restore, audit view.

## Tech Stack

React, Node.js/Express, Transformers.js (`Xenova/bert-base-NER`), MongoDB (optional).

## Getting Started

Requires Node.js 18+. Internet is needed only for the first model download.

```bash
# Backend
npm install
npm run download-model     # one time, caches the model in ./models
npm start                  # http://localhost:3000

# Frontend (second terminal)
cd pii-client
npm install
npm start
```

If the download reports a missing quantized file, set `NER_DTYPE=fp32` and retry.

```bash
npm test                   # unit tests
npm run benchmark          # latency p50/p95 vs 200 ms target
```

## API

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/scrub` | `{ text }` returns `{ scrubbedText, sessionId, entities, metrics }` |
| POST | `/api/rehydrate` | `{ sessionId, text }` returns `{ restoredText }` |
| POST | `/api/upload` | Redact an uploaded `.txt` file (max 2 MB) |
| GET | `/api/logs` | Last 10 audit entries (redacted only) |

`/api/chat` is kept as a legacy alias of `/api/scrub`.

## Configuration

Optional environment variables: `PORT` (3000), `MONGO_URI`, `NER_DTYPE` (`q8`), `NER_MIN_SCORE` (0.7), `NER_MODEL_DIR` (`./models`), `NER_DEBUG=1` to log raw model tokens.

## Notes and Limitations

- The API has no authentication and CORS is open, so run it on localhost or add auth before exposing it.
- NER covers people, locations and organizations only; regex rules target common Indian and international formats.
- Detection is statistical, so review output before sharing sensitive data.

## License

ISC
<img width="1181" height="827" alt="Screenshot 2026-12-22 125755" src="https://github.com/user-attachments/assets/4499d3d8-d9eb-4ce4-b18f-b7316b1a6417" />
<img width="1515" height="1025" alt="Screenshot 2026-12-22 125641" src="https://github.com/user-attachments/assets/42dc0fdb-00c3-443a-b382-17272463d019" />
