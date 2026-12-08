# A.U.D.I.O frontend

Responsive React, TypeScript, Vite, and Tailwind frontend for the repository's local FastAPI audio inference API. The interface provides a cinematic purple landing page and an actual file upload analysis flow. It does not invent history, chat, or browser microphone inference endpoints.

## Run on Windows

From the repository root, start the backend after installing Python requirements and making FFmpeg/ffprobe available:

```powershell
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8000
```

In another terminal:

```powershell
cd frontend
npm ci
Copy-Item .env.example .env.local
npm run dev
```

Open the Vite URL shown in the terminal. The environment example points at `http://127.0.0.1:8000`. Run `npm run build` for a production build and `npm test` for the existing isolated API-contract and result-semantics tests.

## Backend integration

`VITE_API_BASE_URL` sets the FastAPI origin. The API service uses only these verified routes:

| Method and path | Contract |
| --- | --- |
| `GET /api/health` | `status`, `model_loaded`, `device`, model name/version/checkpoint hash, and safe model load error |
| `POST /api/analyze` | Multipart field `file`; backend accepts M4A/WAV/FLAC/MP3/OGG/AIFF up to 50 MiB |

The browser sends the original file only after the user clicks **Analyze Audio**. The backend checks the extension, MIME/container, readability, size and duration; converts it to mono 16 kHz PCM WAV; and passes it through checkpoint-configured preprocessing. It removes temporary files after analysis. The frontend does not duplicate that preprocessing.

Results are displayed only when the response includes an available detection with consistent classification and scores, model/checkpoint/request provenance, model version, and processing time. Scores and window plots use the actual response values. Missing optional audio metadata stays unreported. A result is labeled as an experimental model estimate, never proof of identity or fraud.

Health polling runs every 15 seconds and reports backend and checkpoint readiness separately. Upload errors, including HTTP 422, 413, 503 and 500, are displayed from the API response. If no trained checkpoint is available at the configured path, the backend remains online but reports `model_loaded: false`; analysis returns HTTP 503.

## Current limitations

- The repository has no checkpoint file committed. Real inference requires a trained checkpoint at the configured path.
- Repository evaluation documentation says an independent untouched test split is pending; the model has no independently validated accuracy claim.
- The backend exposes no browser microphone inference, history, or chat routes. Those features are not presented as working frontend capabilities.
- The supplied Figma screenshot was not available in the attached files, so the page follows the written purple/lavender cinematic visual direction.
