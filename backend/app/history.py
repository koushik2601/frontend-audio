"""SQLite persistence for prediction metadata only; audio bytes are never stored."""
from __future__ import annotations

import sqlite3
import uuid
from contextlib import contextmanager
from dataclasses import asdict, dataclass
from datetime import UTC, date, datetime
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class DetectionRecord:
    detection_id: str
    timestamp_utc: str
    classification: str
    bona_fide_score: float
    spoof_score: float
    confidence: float
    model_version: str
    input_source: str
    processing_duration_ms: float
    filename: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class DetectionHistory:
    """Small repository wrapper that opens short-lived SQLite connections."""

    def __init__(self, database_path: Path | str) -> None:
        self.database_path = Path(database_path).expanduser().resolve()
        self.database_path.parent.mkdir(parents=True, exist_ok=True)
        self.initialize()

    def _connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.database_path, timeout=5.0)
        connection.row_factory = sqlite3.Row
        connection.execute("PRAGMA busy_timeout = 5000")
        return connection

    @contextmanager
    def _session(self):
        connection = self._connect()
        try:
            with connection:
                yield connection
        finally:
            connection.close()

    def initialize(self) -> None:
        with self._session() as connection:
            connection.execute("PRAGMA journal_mode = WAL")
            connection.execute(
                """CREATE TABLE IF NOT EXISTS detections (
                    detection_id TEXT PRIMARY KEY,
                    timestamp_utc TEXT NOT NULL,
                    classification TEXT NOT NULL CHECK(classification IN ('BONA_FIDE','SPOOF','UNKNOWN')),
                    bona_fide_score REAL NOT NULL CHECK(bona_fide_score BETWEEN 0 AND 1),
                    spoof_score REAL NOT NULL CHECK(spoof_score BETWEEN 0 AND 1),
                    confidence REAL NOT NULL CHECK(confidence BETWEEN 0 AND 1),
                    model_version TEXT NOT NULL,
                    input_source TEXT NOT NULL CHECK(input_source IN ('file_upload','live_microphone')),
                    processing_duration_ms REAL NOT NULL CHECK(processing_duration_ms >= 0),
                    filename TEXT
                )"""
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS detections_timestamp_idx ON detections(timestamp_utc DESC)"
            )
            connection.execute(
                "CREATE INDEX IF NOT EXISTS detections_classification_idx ON detections(classification)"
            )

    @staticmethod
    def _row(row: sqlite3.Row | None) -> DetectionRecord | None:
        return DetectionRecord(**dict(row)) if row is not None else None

    def save(
        self,
        *,
        classification: str,
        bona_fide_score: float,
        spoof_score: float,
        model_version: str,
        input_source: str,
        processing_duration_ms: float,
        filename: str | None = None,
        detection_id: str | None = None,
        timestamp_utc: str | None = None,
    ) -> DetectionRecord:
        if classification not in {"BONA_FIDE", "SPOOF", "UNKNOWN"}:
            raise ValueError("Unsupported detection classification")
        if input_source not in {"file_upload", "live_microphone"}:
            raise ValueError("Unsupported detection input source")
        if not 0 <= bona_fide_score <= 1 or not 0 <= spoof_score <= 1:
            raise ValueError("Detection scores must be between zero and one")
        if processing_duration_ms < 0:
            raise ValueError("Processing duration cannot be negative")
        if not model_version:
            raise ValueError("Model version is required")
        record = DetectionRecord(
            detection_id=detection_id or str(uuid.uuid4()),
            timestamp_utc=timestamp_utc or datetime.now(UTC).isoformat(),
            classification=classification,
            bona_fide_score=float(bona_fide_score),
            spoof_score=float(spoof_score),
            confidence=float(max(bona_fide_score, spoof_score)),
            model_version=model_version,
            input_source=input_source,
            processing_duration_ms=float(processing_duration_ms),
            filename=Path(filename).name if filename else None,
        )
        with self._session() as connection:
            connection.execute(
                """INSERT INTO detections (
                    detection_id,timestamp_utc,classification,bona_fide_score,spoof_score,
                    confidence,model_version,input_source,processing_duration_ms,filename
                ) VALUES (?,?,?,?,?,?,?,?,?,?)""",
                tuple(record.to_dict().values()),
            )
        return record

    def get(self, detection_id: str) -> DetectionRecord | None:
        with self._session() as connection:
            row = connection.execute(
                "SELECT * FROM detections WHERE detection_id = ?", (detection_id,)
            ).fetchone()
        return self._row(row)

    def list(
        self,
        *,
        limit: int = 25,
        offset: int = 0,
        classification: str | None = None,
        date_from: date | None = None,
        date_to: date | None = None,
        search: str | None = None,
    ) -> tuple[list[DetectionRecord], int]:
        clauses: list[str] = []
        values: list[Any] = []
        if classification:
            clauses.append("classification = ?")
            values.append(classification)
        if date_from:
            clauses.append("date(timestamp_utc) >= ?")
            values.append(date_from.isoformat())
        if date_to:
            clauses.append("date(timestamp_utc) <= ?")
            values.append(date_to.isoformat())
        if search:
            clauses.append("(lower(detection_id) LIKE ? OR lower(model_version) LIKE ? OR lower(input_source) LIKE ? OR lower(coalesce(filename,'')) LIKE ?)")
            needle = f"%{search.strip().lower()}%"
            values.extend([needle] * 4)
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        with self._session() as connection:
            total = int(connection.execute("SELECT COUNT(*) FROM detections" + where, values).fetchone()[0])
            rows = connection.execute(
                "SELECT * FROM detections" + where + " ORDER BY timestamp_utc DESC, detection_id DESC LIMIT ? OFFSET ?",
                [*values, limit, offset],
            ).fetchall()
        return [self._row(row) for row in rows if row is not None], total

    def delete(self, detection_id: str) -> bool:
        with self._session() as connection:
            cursor = connection.execute("DELETE FROM detections WHERE detection_id = ?", (detection_id,))
            return cursor.rowcount > 0

    def clear(self) -> int:
        with self._session() as connection:
            cursor = connection.execute("DELETE FROM detections")
            return cursor.rowcount
