# HelloGemini Agent v0.9.0

Right-side AI coding workspace and sidebar extension for **HelloGemini Studio**, powered by the bundled Python sidecar (`web.py`) with real-time Server-Sent Events (SSE) streaming and Studio `SecretStorage` API key management.

## Features (Phase A)

- Right-side webview chat panel (`secondarySidebar`)
- Bundled Python sidecar (`dist/sidecar/web.py`, resolved via `__dirname`)
- Real-time SSE token streaming from `GET /api/events`
- Provider selector:
  - LM Studio (`localhost:1234`)
  - Ollama (`localhost:11434`)
  - OpenAI
  - OpenAI-Compatible (custom Base URL + model)
  - Google Gemini
  - Anthropic Claude
  - Auto
- API keys stored securely in Studio `SecretStorage` (never written into the repository or `.env`)

## Build & Package

```bash
npm install
npm run compile
npm run package
```
