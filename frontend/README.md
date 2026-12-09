# A.U.D.I.O frontend

React, TypeScript, and Vite client for local file analysis, browser microphone inference, and SQLite-backed detection history.

## Run on Windows

Start the backend from the repository root after installing Python requirements and making FFmpeg/ffprobe available:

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

The environment example points at `http://127.0.0.1:8000`. Run `npm run build` for a production build and `npm test` for frontend tests.

## API routes

| Method and path | Behavior |
| --- | --- |
| `GET /api/health` | Reports service and checkpoint readiness separately. |
| `POST /api/analyze` | Accepts multipart `file`; analyzes the original upload, then stores metadata. |
| `WS /api/live` | Receives mono Float32LE frames and returns actual model predictions for each configured window. |
| `GET /api/history` | Lists records with optional `classification`, `date_from`, `date_to`, `search`, `limit`, and `offset`. |
| `GET /api/history/{detection_id}` | Returns one metadata record. |
| `DELETE /api/history/{detection_id}` | Deletes one record. |
| `DELETE /api/history` | Clears all history and returns the count deleted. |

The live WebSocket handshake starts with JSON `{ "type": "start", "sample_rate_hz": 48000, "channels": 1, "encoding": "float32le" }`. The browser's actual AudioContext sample rate is sent; the server validates it, converts each configured window through the same preprocessing used by training, and calls `LocalVoicePredictor`. Binary messages are little-endian float32 mono chunks no larger than one second. Control messages support `pause`, `resume`, and `stop`; pausing resets the rolling buffer so speech alerts are not analyzed as mic input. The browser displays window sequence, scores, quality, latency, model version, and whether metadata persistence succeeded. It requests microphone access only after **Start recording** and stops all tracks when capture ends.

Voice alerts are optional, user-controlled browser text-to-speech. They are off unless previously enabled in the browser setting. A new SPOOF classification is spoken once, then capture resumes. Live scores remain experimental estimates, not proof of identity or fraud.

## History storage and privacy

SQLite stores detection ID, UTC timestamp, classification, scores/confidence, model version, input source, processing duration, and the uploaded filename when available. It never stores microphone samples or uploaded recording bytes. The default database path is `data/processed/detection_history.sqlite3` (ignored by Git). Set `SONARA_HISTORY_DB` to use a different file. History stays on the backend host until deleted with the History page or DELETE routes.

The browser sends the original uploaded file only after the user clicks **Analyze Audio**. The backend validates the extension, MIME/container, readability, size, and duration; converts it to mono 16 kHz PCM WAV; and applies checkpoint-configured preprocessing. Temporary upload/conversion files are removed after analysis.

## Model availability

The repository does not contain a trained checkpoint. Real predictions require one at `checkpoints/user_audio_human_plus_ai/best.pt` or a path configured with `SONARA_CHECKPOINT_PATH`. The independent untouched test split is pending, so the model has no independently validated accuracy claim.
