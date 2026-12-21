# 🛡️ PII-Shield – AI-Powered PII Detection & Redaction

PII-Shield is a privacy-focused web application that detects and redacts Personally Identifiable Information (PII) from text and uploaded `.txt` files using regex patterns and a locally executed BERT-based NER model.

## ✨ Key Features

- **PII Detection:** Identifies email addresses, phone numbers, and person names.
- **Hybrid Detection:** Combines regex matching with AI-based Named Entity Recognition.
- **Local AI Processing:** Uses Hugging Face Transformers.js and `Xenova/bert-base-NER`.
- **Automatic Redaction:** Replaces detected information with placeholders such as `[EMAIL_REDACTED]` and `[NAME_1]`.
- **File Processing:** Supports uploading and redacting `.txt` files.
- **Audit Dashboard:** Stores processing logs in MongoDB for activity tracking.

## 🛠️ Tech Stack

- **Frontend:** React.js, Axios, CSS
- **Backend:** Node.js, Express.js
- **Database:** MongoDB, Mongoose
- **AI/NLP:** Hugging Face Transformers.js, BERT-based NER
- **File Handling:** Multer

## ⚙️ How It Works

1. Accepts text input or uploaded `.txt` files.
2. Uses regex to detect structured PII such as emails and phone numbers.
3. Uses a local BERT-based NER model to identify person names.
4. Replaces detected information with redaction tokens.
5. Stores processing records in MongoDB.


## 🔌 API Endpoints

| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/chat` | Redacts PII from text |
| POST | `/api/upload` | Processes uploaded text files |
| GET | `/api/logs` | Retrieves recent audit logs |

## 🔮 Future Improvements

- Support for additional PII categories.
- Improved entity detection and token mapping.
- Configurable redaction policies.
- Enhanced security for audit logs.
