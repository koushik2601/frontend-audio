"""A.U.D.I.O local FastAPI inference service."""
from __future__ import annotations

import asyncio
import hashlib
import json
import logging
import os
import sqlite3
import shutil
import subprocess
import tempfile
import threading
import time
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from pathlib import Path
from typing import Any

import soundfile as sf
import numpy as np
import torch
from fastapi import FastAPI, File, HTTPException, Query, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware

from inference.predict import LocalVoicePredictor
from backend.app.history import DetectionHistory
from streaming.audio_buffer import BoundedAudioBuffer
from training.audio_preprocessing import AudioProcessingError, preprocess_waveform, process_audio_file

ROOT = Path(__file__).resolve().parents[2]
LOGGER = logging.getLogger(__name__)
MAX_UPLOAD_BYTES = 50 * 1024 * 1024
MAX_LIVE_SESSIONS = 4
MAX_LIVE_SESSION_SECONDS = 30 * 60
MAX_LIVE_CHUNK_SECONDS = 1
MIN_LIVE_SAMPLE_RATE_HZ = 8000
MAX_LIVE_SAMPLE_RATE_HZ = 96000
FORMATS = {".m4a", ".wav", ".wave", ".flac", ".mp3", ".ogg", ".aiff", ".aif"}
ALLOWED_CONTAINERS = {
    ".m4a": {"mov", "mp4", "m4a", "3gp", "3g2", "mj2"},
    ".wav": {"wav"}, ".wave": {"wav"}, ".flac": {"flac"},
    ".mp3": {"mp3"}, ".ogg": {"ogg"}, ".aiff": {"aiff", "aif"}, ".aif": {"aiff", "aif"},
}
MIME_BY_SUFFIX = {
    ".m4a": {"audio/mp4", "audio/x-m4a", "audio/m4a", "application/octet-stream"},
    ".wav": {"audio/wav", "audio/x-wav", "audio/wave", "application/octet-stream"},
    ".wave": {"audio/wav", "audio/x-wav", "audio/wave", "application/octet-stream"},
    ".flac": {"audio/flac", "audio/x-flac", "application/octet-stream"},
    ".mp3": {"audio/mpeg", "audio/mp3", "application/octet-stream"},
    ".ogg": {"audio/ogg", "application/ogg", "application/octet-stream"},
    ".aiff": {"audio/aiff", "audio/x-aiff", "application/octet-stream"},
    ".aif": {"audio/aiff", "audio/x-aiff", "application/octet-stream"},
}


def _checkpoint_path() -> Path:
    configured = os.getenv("SONARA_CHECKPOINT_PATH")
    return Path(configured).expanduser() if configured else ROOT / "checkpoints" / "user_audio_human_plus_ai" / "best.pt"


def _history_path() -> Path:
    configured = os.getenv("SONARA_HISTORY_DB")
    return Path(configured).expanduser() if configured else ROOT / "data" / "processed" / "detection_history.sqlite3"


@asynccontextmanager
async def lifespan(app: FastAPI):
    app.state.predictor = None
    app.state.model_error = None
    app.state.predictor_lock = threading.Lock()
    app.state.history_store = DetectionHistory(_history_path())
    app.state.live_session_slots = threading.BoundedSemaphore(MAX_LIVE_SESSIONS)
    checkpoint = _checkpoint_path()
    try:
        app.state.predictor = LocalVoicePredictor(checkpoint, os.getenv("SONARA_DEVICE", "auto"))
        app.state.checkpoint_sha256 = hashlib.sha256(checkpoint.read_bytes()).hexdigest()
    except Exception as exc:  # service remains healthy so callers can distinguish API/model status
        app.state.model_error = f"Model unavailable ({type(exc).__name__}). Configure a valid SONARA_CHECKPOINT_PATH."
        app.state.checkpoint_sha256 = None
    yield


app = FastAPI(title="A.U.D.I.O Inference API", version="1.0.0", lifespan=lifespan)
origins = [item.strip() for item in os.getenv("SONARA_CORS_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174").split(",") if item.strip()]
app.add_middleware(CORSMiddleware, allow_origins=origins, allow_credentials=False, allow_methods=["GET", "POST", "DELETE"], allow_headers=["*"])


def _history_store() -> DetectionHistory:
    store = getattr(app.state, "history_store", None)
    if store is None:
        store = DetectionHistory(_history_path())
        app.state.history_store = store
    return store


def _classification(bona_fide_score: float, spoof_score: float) -> str:
    if bona_fide_score == spoof_score:
        return "UNKNOWN"
    return "BONA_FIDE" if bona_fide_score > spoof_score else "SPOOF"


@app.get("/api/health")
def health() -> dict[str, Any]:
    predictor = app.state.predictor
    model = None
    if predictor:
        model = {
            "name": "LFCCCNNDetector",
            "version": f"checkpoint-epoch-{predictor.checkpoint_epoch}",
            "checkpoint_sha256": app.state.checkpoint_sha256,
        }
    return {
        "status": "online", "model_loaded": predictor is not None,
        "device": str(predictor.device) if predictor else None,
        "model": model, "error": app.state.model_error,
    }


def _run_process(command: list[str]) -> subprocess.CompletedProcess[str]:
    try:
        result = subprocess.run(command, capture_output=True, text=True, timeout=90, check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise ValueError("Audio decoding failed. Ensure FFmpeg is installed and the audio codec is supported.") from exc
    if result.returncode:
        raise ValueError("Audio is corrupted or uses an unsupported codec.")
    return result


def _analyze_bytes(data: bytes, filename: str, content_type: str) -> dict[str, Any]:
    suffix = Path(filename).suffix.lower()
    if suffix not in FORMATS:
        raise ValueError("Unsupported audio format. Use M4A, WAV, FLAC, MP3, OGG, or AIFF.")
    mime = (content_type or "application/octet-stream").split(";", 1)[0].strip().lower()
    if mime not in MIME_BY_SUFFIX[suffix]:
        raise ValueError("File extension and audio MIME type do not match.")
    if not data:
        raise ValueError("Audio file is empty.")
    ffmpeg = os.getenv("FFMPEG_BINARY") or shutil.which("ffmpeg")
    ffprobe = os.getenv("FFPROBE_BINARY") or shutil.which("ffprobe")
    if not ffmpeg or not ffprobe:
        raise ValueError("FFmpeg and ffprobe are required to decode uploaded audio.")
    with tempfile.TemporaryDirectory(prefix="sonara-") as directory:
        source = Path(directory) / f"original{suffix}"
        converted = Path(directory) / "prepared.wav"
        source.write_bytes(data)
        probe = _run_process([ffprobe, "-v", "error", "-select_streams", "a:0", "-show_entries", "format=format_name,duration:stream=sample_rate,channels", "-of", "json", str(source)])
        try:
            metadata = json.loads(probe.stdout)
            fmt = set(metadata["format"]["format_name"].split(","))
            stream = metadata["streams"][0]
            duration = float(metadata["format"]["duration"])
            sample_rate = int(stream["sample_rate"])
            channels = int(stream["channels"])
        except (ValueError, KeyError, IndexError, TypeError, json.JSONDecodeError) as exc:
            raise ValueError("The file does not contain a readable audio stream.") from exc
        if not fmt.intersection(ALLOWED_CONTAINERS[suffix]):
            raise ValueError("File extension does not match its detected audio content.")
        if duration <= 0 or duration > 60 * 60:
            raise ValueError("Audio duration must be greater than zero and no more than one hour.")
        _run_process([ffmpeg, "-nostdin", "-v", "error", "-i", str(source), "-map", "0:a:0", "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", "-f", "wav", str(converted)])
        # Decode the normalized WAV through the same configured preprocessing used by training.
        # The live predictor owns the exact checkpoint preprocessing config.
        predictor = app.state.predictor
        windows, _ = process_audio_file(converted, predictor.preprocessing)
        predictions = [predictor.predict_window(window) for window in windows]
        mean_logits = np.mean(np.asarray([item["logits"] for item in predictions], dtype=np.float32), axis=0)
        recording_scores = torch.softmax(torch.from_numpy(mean_logits), dim=0).tolist()
        bona_fide, spoof = (float(score) for score in recording_scores)
        if abs(bona_fide - spoof) < 1e-12:
            classification = "UNKNOWN"
        else:
            classification = "BONA_FIDE" if bona_fide > spoof else "SPOOF"
        request_id = str(uuid.uuid4())
        provenance = {
            "model_name": "LFCCCNNDetector", "model_version": f"checkpoint-epoch-{predictor.checkpoint_epoch}",
            "checkpoint_sha256": app.state.checkpoint_sha256, "inference_id": request_id,
            "generated_at": datetime.now(timezone.utc).isoformat(), "source": "local_fastapi_checkpoint",
            "device": str(predictor.device),
            "class_mapping": {"bona_fide": 0, "spoof": 1},
            "score_aggregation": "softmax_mean_window_logits", "evaluation_status": "independent_test_pending",
        }
        return {
            "request_id": request_id, "status": "completed", "classification": classification,
            "bona_fide_score": bona_fide, "spoof_score": spoof, "model_status": "available",
            "model_version": provenance["model_version"], "processing_time_ms": sum(x["inference_latency_ms"] for x in predictions),
            "audio_metadata": {"filename": Path(filename).name, "original_format": suffix.lstrip(".").upper(), "file_size_bytes": len(data), "sha256_original": hashlib.sha256(data).hexdigest(), "duration_seconds": duration, "sample_rate_hz": sample_rate, "channel_count": channels, "prepared_sample_rate_hz": 16000, "prepared_channels": 1, "prepared_encoding": "pcm_s16le"},
            "provenance": provenance,
            "window_predictions": [
                {
                    "window_index": index,
                    "logits": item["logits"],
                    "bona_fide_score": item["bona_fide_score"],
                    "spoof_score": item["spoof_score"],
                    "predicted_class": "BONA_FIDE" if item["logits"][0] > item["logits"][1] else "SPOOF" if item["logits"][1] > item["logits"][0] else "UNKNOWN",
                }
                for index, item in enumerate(predictions)
            ],
            "detection": {"status": "AVAILABLE", "authenticity": classification, "confidence": max(bona_fide, spoof), "bona_fide_score": bona_fide, "spoof_score": spoof, "provenance": provenance, "explanation": "Experimental model estimate only; not verified identity or proof of spoofing."},
        }


@app.post("/api/analyze")
def analyze(file: UploadFile = File(...)) -> dict[str, Any]:
    if app.state.predictor is None:
        raise HTTPException(status_code=503, detail="Inference model is unavailable. Check /api/health for model status.")
    chunks: list[bytes] = []
    total = 0
    while chunk := file.file.read(1024 * 1024):
        total += len(chunk)
        if total > MAX_UPLOAD_BYTES:
            raise HTTPException(status_code=413, detail="Audio exceeds the 50 MB upload limit.")
        chunks.append(chunk)
    data = b"".join(chunks)
    start = time.perf_counter()
    try:
        with app.state.predictor_lock:
            result = _analyze_bytes(data, file.filename or "audio", file.content_type or "")
        result["processing_time_ms"] = max(result["processing_time_ms"], (time.perf_counter() - start) * 1000)
        try:
            record = _history_store().save(
                detection_id=result["request_id"],
                timestamp_utc=result["provenance"]["generated_at"],
                classification=result["classification"],
                bona_fide_score=result["bona_fide_score"],
                spoof_score=result["spoof_score"],
                model_version=result["model_version"],
                input_source="file_upload",
                processing_duration_ms=result["processing_time_ms"],
                filename=result["audio_metadata"]["filename"],
            )
            result["history_saved"] = record.detection_id == result["request_id"]
        except (OSError, sqlite3.Error, ValueError, RuntimeError):
            LOGGER.exception("Could not persist completed file detection metadata")
            result["history_saved"] = False
            result["history_warning"] = "Analysis completed, but detection history could not be saved."
        return result
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (AudioProcessingError, sf.SoundFileRuntimeError) as exc:
        raise HTTPException(status_code=422, detail="Audio preprocessing failed. Verify the file is a supported, valid recording.") from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Inference failed ({type(exc).__name__}).") from exc


@app.get("/api/history")
def get_detection_history(
    classification: str | None = Query(default=None, pattern="^(BONA_FIDE|SPOOF|UNKNOWN)$"),
    date_from: date | None = None,
    date_to: date | None = None,
    search: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=25, ge=1, le=100),
    offset: int = Query(default=0, ge=0),
) -> dict[str, Any]:
    if date_from and date_to and date_from > date_to:
        raise HTTPException(status_code=422, detail="date_from must be on or before date_to")
    items, total = _history_store().list(
        limit=limit, offset=offset, classification=classification,
        date_from=date_from, date_to=date_to, search=search,
    )
    return {"items": [item.to_dict() for item in items], "total": total, "limit": limit, "offset": offset}


@app.get("/api/history/{detection_id}")
def get_detection_history_item(detection_id: str) -> dict[str, Any]:
    record = _history_store().get(detection_id)
    if record is None:
        raise HTTPException(status_code=404, detail="Detection history record was not found")
    return record.to_dict()


@app.delete("/api/history", status_code=200)
def clear_detection_history() -> dict[str, int]:
    return {"deleted": _history_store().clear()}


@app.delete("/api/history/{detection_id}", status_code=200)
def delete_detection_history_item(detection_id: str) -> dict[str, Any]:
    if not _history_store().delete(detection_id):
        raise HTTPException(status_code=404, detail="Detection history record was not found")
    return {"deleted": True, "detection_id": detection_id}


def _infer_live_window(
    predictor: LocalVoicePredictor,
    source_waveform: np.ndarray,
    source_sample_rate_hz: int,
    *,
    skipped_windows: int = 0,
) -> tuple[dict[str, Any], float]:
    started = time.perf_counter()
    prepared = preprocess_waveform(source_waveform, source_sample_rate_hz, predictor.preprocessing)
    expected_samples = predictor.preprocessing.samples_per_window
    if prepared.size != expected_samples:
        raise ValueError(f"Preprocessing produced {prepared.size} samples; expected {expected_samples}")
    with app.state.predictor_lock:
        payload = predictor.predict_window(prepared, skipped_inference_windows=skipped_windows)
    return payload, (time.perf_counter() - started) * 1000.0


@app.websocket("/api/live")
async def live_audio(websocket: WebSocket) -> None:
    origin = websocket.headers.get("origin")
    if origin and origin not in origins:
        await websocket.close(code=1008, reason="Origin is not allowed")
        return
    predictor = getattr(app.state, "predictor", None)
    if predictor is None:
        await websocket.close(code=1013, reason="Inference model is unavailable")
        return
    slots = getattr(app.state, "live_session_slots", None)
    if slots is None:
        slots = threading.BoundedSemaphore(MAX_LIVE_SESSIONS)
        app.state.live_session_slots = slots
    if not slots.acquire(blocking=False):
        await websocket.close(code=1013, reason="All live inference slots are busy")
        return

    await websocket.accept()
    session_started = time.monotonic()
    sequence = 0
    buffer: BoundedAudioBuffer | None = None
    try:
        try:
            start = await asyncio.wait_for(websocket.receive_json(), timeout=10)
        except (asyncio.TimeoutError, ValueError):
            await websocket.send_json({"type": "error", "detail": "Send a live audio start message within 10 seconds."})
            await websocket.close(code=1008)
            return
        sample_rate = start.get("sample_rate_hz") if isinstance(start, dict) else None
        channels = start.get("channels") if isinstance(start, dict) else None
        encoding = start.get("encoding") if isinstance(start, dict) else None
        if not isinstance(start, dict) or start.get("type") != "start" or type(sample_rate) is not int or not MIN_LIVE_SAMPLE_RATE_HZ <= sample_rate <= MAX_LIVE_SAMPLE_RATE_HZ or channels != 1 or encoding != "float32le":
            await websocket.send_json({
                "type": "error",
                "detail": f"Start requires mono float32le audio at {MIN_LIVE_SAMPLE_RATE_HZ}–{MAX_LIVE_SAMPLE_RATE_HZ} Hz.",
            })
            await websocket.close(code=1008)
            return
        audio_config = predictor.preprocessing.audio
        window_seconds = audio_config.fixed_window_seconds
        hop_seconds = audio_config.window_hop_seconds
        buffer = BoundedAudioBuffer(sample_rate_hz=sample_rate, window_seconds=window_seconds, hop_seconds=hop_seconds)
        model_version = f"checkpoint-epoch-{predictor.checkpoint_epoch}"
        await websocket.send_json({
            "type": "ready", "sample_rate_hz": sample_rate,
            "target_sample_rate_hz": audio_config.sample_rate_hz,
            "window_seconds": window_seconds, "hop_seconds": hop_seconds,
            "model_version": model_version, "device": str(predictor.device),
        })

        while True:
            if time.monotonic() - session_started > MAX_LIVE_SESSION_SECONDS:
                await websocket.send_json({"type": "error", "detail": "Live session reached its 30-minute limit."})
                await websocket.close(code=1008)
                break
            message = await websocket.receive()
            if message.get("type") == "websocket.disconnect":
                break
            if message.get("text") is not None:
                try:
                    control = json.loads(message["text"])
                except json.JSONDecodeError:
                    await websocket.send_json({"type": "error", "detail": "Control messages must be valid JSON."})
                    continue
                if not isinstance(control, dict):
                    await websocket.send_json({"type": "error", "detail": "Control messages must be JSON objects."})
                    continue
                if control.get("type") == "stop":
                    await websocket.send_json({"type": "stopped", "windows_processed": sequence})
                    break
                if control.get("type") in {"pause", "resume"}:
                    buffer.reset_after_discontinuity()
                    await websocket.send_json({"type": "buffer_reset", "reason": "voice_alert_pause"})
                    continue
                await websocket.send_json({"type": "error", "detail": "Unknown live control message."})
                continue
            raw = message.get("bytes")
            if raw is None or not raw or len(raw) % 4:
                await websocket.send_json({"type": "error", "detail": "Audio frames must contain mono float32le samples."})
                continue
            if len(raw) > sample_rate * MAX_LIVE_CHUNK_SECONDS * 4:
                await websocket.send_json({"type": "error", "detail": "Audio frame exceeds the one-second limit."})
                await websocket.close(code=1009)
                break
            waveform = np.frombuffer(raw, dtype="<f4").astype(np.float32, copy=True)
            if not np.isfinite(waveform).all():
                await websocket.send_json({"type": "error", "detail": "Audio frame contains non-finite samples."})
                continue
            buffer.append(waveform)
            for window in buffer.pop_ready_windows():
                started = time.perf_counter()
                payload, model_duration_ms = await asyncio.to_thread(
                    _infer_live_window, predictor, window.waveform, sample_rate,
                    skipped_windows=window.skipped_windows_before,
                )
                sequence += 1
                bona_fide = float(payload["bona_fide_score"])
                spoof = float(payload["spoof_score"])
                classification = _classification(bona_fide, spoof)
                detection_id = str(uuid.uuid4())
                processing_duration_ms = max(model_duration_ms, (time.perf_counter() - started) * 1000.0)
                try:
                    record = await asyncio.to_thread(
                        _history_store().save,
                        detection_id=detection_id, classification=classification,
                        bona_fide_score=bona_fide, spoof_score=spoof, model_version=model_version,
                        input_source="live_microphone", processing_duration_ms=processing_duration_ms,
                    )
                    history_saved = record.detection_id == detection_id
                except (OSError, sqlite3.Error, ValueError, RuntimeError):
                    LOGGER.exception("Could not persist completed live detection metadata")
                    history_saved = False
                await websocket.send_json({
                    "type": "prediction", "detection_id": detection_id,
                    "timestamp_utc": datetime.now(timezone.utc).isoformat(), "sequence": sequence,
                    "classification": classification, "bona_fide_score": bona_fide,
                    "spoof_score": spoof, "confidence": max(bona_fide, spoof),
                    "model_version": model_version, "input_source": "live_microphone",
                    "processing_duration_ms": processing_duration_ms,
                    "inference_latency_ms": payload["inference_latency_ms"],
                    "audio_quality": payload["audio_quality"], "device": payload["device"],
                    "history_saved": history_saved,
                })
    except WebSocketDisconnect:
        return
    except (AudioProcessingError, OSError, ValueError, RuntimeError, TypeError) as exc:
        LOGGER.exception("Live audio session failed")
        try:
            await websocket.send_json({"type": "error", "detail": f"Live inference stopped ({type(exc).__name__})."})
            await websocket.close(code=1011)
        except RuntimeError:
            pass
    finally:
        slots.release()
