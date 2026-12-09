export type BackendStatus = 'checking' | 'connected' | 'unavailable'
export interface BackendHealth {
  status: BackendStatus
  modelLoaded: boolean
  device?: string | null
  model?: { name: string; version: string; checkpoint_sha256: string } | null
  error?: string | null
}
export type DetectionStatus = 'AVAILABLE' | 'UNAVAILABLE'
export type Authenticity = 'BONA_FIDE' | 'SPOOF' | 'UNKNOWN'

export interface AudioValidation {
  status: 'PASS' | 'FAIL'
  originalFormat: 'M4A' | 'WAV' | 'FLAC' | 'MP3' | 'OGG' | 'AIFF' | null
  fileSizeBytes: number
  durationSeconds: number | null
}

export interface InferenceProvenance {
  modelName?: string
  modelVersion?: string
  checkpointSha256?: string
  inferenceId?: string
  generatedAt?: string
  source?: string
  device?: string
  classMapping?: Record<string, number>
  scoreAggregation?: string
  evaluationStatus?: string
}

export interface WindowPrediction {
  windowIndex: number
  logits: [number, number]
  bonaFideScore: number
  spoofScore: number
  predictedClass: Authenticity
}

export interface AnalysisResponse {
  audio_metadata?: {
    filename?: string
    original_format?: string
    file_size_bytes?: number
    duration_seconds?: number
    sample_rate_hz?: number
    channel_count?: number
    prepared_sample_rate_hz?: number
    prepared_channels?: number
    prepared_encoding?: string
    sha256_original?: string
  }
  model_version?: string
  processing_time_ms?: number
  provenance?: InferenceProvenance
  window_predictions?: Array<{
    window_index: number
    logits: [number, number]
    bona_fide_score: number
    spoof_score: number
    predicted_class: Authenticity
  }>
  detection: {
    status: DetectionStatus
    authenticity: Authenticity
    confidence?: number
    provenance?: InferenceProvenance
    explanation?: string
    bonaFideScore?: number
    spoofScore?: number
    processingTimeMs?: number
    modelVersion?: string
    windowPredictions?: WindowPrediction[]
  }
  validation?: AudioValidation
}

export interface AnalysisViewResult {
  validation: AudioValidation
  detection: AnalysisResponse['detection']
  audioMetadata?: AnalysisResponse['audio_metadata']
}

export interface DetectionHistoryRecord {
  detection_id: string
  timestamp_utc: string
  classification: Authenticity
  bona_fide_score: number
  spoof_score: number
  confidence: number
  model_version: string
  input_source: 'file_upload' | 'live_microphone'
  processing_duration_ms: number
  filename: string | null
}

export interface DetectionHistoryPage {
  items: DetectionHistoryRecord[]
  total: number
  limit: number
  offset: number
}

export interface LivePrediction {
  type: 'prediction'
  detection_id: string
  timestamp_utc: string
  sequence: number
  classification: Authenticity
  bona_fide_score: number
  spoof_score: number
  confidence: number
  model_version: string
  input_source: 'live_microphone'
  processing_duration_ms: number
  inference_latency_ms: number
  audio_quality: { status: string; rms: number; peak: number; clipped_fraction: number; details: string[] }
  device: string
  history_saved: boolean
}
