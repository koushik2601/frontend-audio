import { useEffect, useRef, useState, type ChangeEvent, type DragEvent } from 'react'
import { Activity, AlertCircle, AudioLines, FileAudio2, Upload, X } from 'lucide-react'
import { api } from '../services/api'
import { createAnalysisView } from '../services/analysisSemantics'
import { getAudioFormat, MAX_AUDIO_FILE_BYTES } from '../services/audioDecoder'
import type { AnalysisViewResult, AudioValidation, BackendStatus } from '../types'

const accepted = '.m4a,.wav,.wave,.flac,.mp3,.ogg,.aiff,.aif'
const formatBytes = (bytes: number) => bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1048576).toFixed(1)} MB`
type Props = { status: BackendStatus; modelLoaded: boolean; modelError: string | null; onResult: (result: AnalysisViewResult | null) => void }

export default function AudioAnalysisPage({ status, modelLoaded, modelError, onResult }: Props) {
  const [file, setFile] = useState<File | null>(null)
  const [result, setResult] = useState<AnalysisViewResult | null>(null)
  const [error, setError] = useState('')
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const [duration, setDuration] = useState<number | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const objectUrl = useRef('')
  useEffect(() => () => { if (objectUrl.current) URL.revokeObjectURL(objectUrl.current) }, [])

  const choose = (candidate?: File) => {
    if (!candidate) return
    setError(''); setResult(null); onResult(null); setDuration(null)
    if (objectUrl.current) URL.revokeObjectURL(objectUrl.current)
    objectUrl.current = ''
    if (!getAudioFormat(candidate)) { setFile(null); setError('Choose an M4A, WAV, FLAC, MP3, OGG, or AIFF audio file.'); return }
    if (candidate.size === 0) { setFile(null); setError('The selected audio file is empty.'); return }
    if (candidate.size > MAX_AUDIO_FILE_BYTES) { setFile(null); setError('This file exceeds the 50 MB upload limit.'); return }
    objectUrl.current = URL.createObjectURL(candidate)
    setFile(candidate)
  }
  const clear = () => { if (busy) return; if (objectUrl.current) URL.revokeObjectURL(objectUrl.current); objectUrl.current = ''; setFile(null); setDuration(null); setResult(null); setError(''); onResult(null) }
  const analyze = async () => {
    if (!file || busy) return
    if (duration !== null && (duration <= 0 || duration > 60 * 60)) { setError('Audio duration must be greater than zero and no more than one hour.'); return }
    setBusy(true); setError(''); setResult(null); setUploadProgress(0)
    try {
      const response = await api.analyze(file, setUploadProgress)
      const validation: AudioValidation = { status: 'PASS', originalFormat: getAudioFormat(file), fileSizeBytes: file.size, durationSeconds: duration }
      const view = createAnalysisView(response, validation)
      if (view.detection.status !== 'AVAILABLE') throw new Error('The backend completed without an available model result. Check model status and try again.')
      setResult(view); onResult(view)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The inference request could not be completed.')
      onResult(null)
    } finally { setBusy(false); setUploadProgress(null) }
  }

  const detection = result?.detection
  const classification = detection?.authenticity
  const score = (value?: number) => typeof value === 'number' ? `${(value * 100).toFixed(2)}%` : '—'
  const drop = (event: DragEvent<HTMLDivElement>) => { event.preventDefault(); setDragging(false); choose(event.dataTransfer.files[0]) }
  const pick = (event: ChangeEvent<HTMLInputElement>) => { choose(event.target.files?.[0]); event.target.value = '' }

  return <section className="detection-page" aria-labelledby="analysis-heading">
    <header className="detection-header"><div><p className="detection-kicker">A.U.D.I.O · LOCAL INFERENCE</p><h1 id="analysis-heading">Analyze a voice recording</h1><p className="detection-platform">Select a file, preview it, then start analysis when you are ready.</p></div><div className="model-connection" role="status"><span className={`status-dot ${status === 'connected' && modelLoaded ? 'connected' : status === 'checking' ? 'checking' : 'unavailable'}`} />{status === 'checking' ? 'CHECKING BACKEND' : status === 'unavailable' ? 'BACKEND OFFLINE' : modelLoaded ? 'MODEL AVAILABLE' : 'MODEL UNAVAILABLE'}</div></header>

    <div className="detection-grid">
      <section className="detection-panel upload-panel" aria-labelledby="upload-title"><div className="panel-heading"><div><p className="detection-kicker">AUDIO INPUT</p><h2 id="upload-title">Upload a recording</h2></div></div>
        {!file ? <div className={`detection-dropzone${dragging ? ' dragging' : ''}`} onDragOver={(event) => { event.preventDefault(); setDragging(true) }} onDragLeave={() => setDragging(false)} onDrop={drop} onClick={() => input.current?.click()} role="button" tabIndex={0} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') input.current?.click() }}>
          <input ref={input} type="file" accept={accepted} onChange={pick} hidden /><span className="detection-upload-icon"><Upload size={20} /></span><strong>Choose or drop an audio file</strong><span>M4A · WAV · FLAC · MP3 · OGG · AIFF · up to 50 MB</span>
        </div> : <div className="detection-selected"><div className="detection-file-row"><span className="detection-file-icon"><FileAudio2 size={19} /></span><div className="detection-file-meta"><strong title={file.name}>{file.name}</strong><span>{getAudioFormat(file)} · {formatBytes(file.size)}{duration !== null ? ` · ${duration.toFixed(1)} sec` : ''}</span></div><button className="icon-button" aria-label="Remove recording" disabled={busy} onClick={clear}><X size={16} /></button></div><audio src={objectUrl.current} preload="metadata" controls className="native-audio" onLoadedMetadata={(event) => { const value = event.currentTarget.duration; setDuration(Number.isFinite(value) ? value : null) }} /><button className="button button-primary detection-run" disabled={busy} onClick={() => void analyze()}>{busy ? <><Activity size={16} className="detection-spin" />{uploadProgress !== null && uploadProgress < 100 ? `Uploading · ${uploadProgress}%` : 'Waiting for inference…'}</> : 'Analyze Audio'}</button><p className="upload-consent">The original file is sent to the configured backend only when you click Analyze Audio.</p></div>}
        {error && <p className="detection-error" role="alert"><AlertCircle size={16} />{error}</p>}
        {status === 'connected' && !modelLoaded && modelError && <p className="detection-error" role="status">{modelError}</p>}
        <p className="upload-limit-note">Accepted formats and 50 MB limit are validated by the backend. Audio is converted and preprocessed server-side.</p>
      </section>

      <section className="detection-panel result-panel" aria-labelledby="result-title" aria-live="polite"><div className="panel-heading"><div><p className="detection-kicker">MODEL RESULT</p><h2 id="result-title">Detection summary</h2></div></div>
        {busy ? <div className="detection-loading"><span className="progress-spinner" /><p>Uploading the original recording and waiting for actual model inference…</p></div> : detection ? <><div className={`result-class result-${classification?.toLowerCase()}`}><span>CLASSIFICATION</span><strong>{classification?.replace('_', ' ')}</strong></div><div className="detection-score-grid"><Score label="Bona fide score" value={detection.bonaFideScore} /><Score label="Spoof score" value={detection.spoofScore} /><Score label="Model confidence" value={detection.confidence} /></div><p className="detection-honesty">{classification === 'BONA_FIDE' ? 'The model estimates characteristics more consistent with bona fide speech.' : classification === 'SPOOF' ? 'The model estimates characteristics more associated with spoofed speech.' : 'Inconclusive — the model did not produce a decisive classification.'} These are experimental model estimates, not proof of identity or fraud.</p><details className="detection-diagnostics"><summary>Audio, model & window details</summary><div className="diagnostic-grid"><span>Filename</span><b>{result.audioMetadata?.filename ?? 'Not reported'}</b><span>File format</span><b>{result.audioMetadata?.original_format ?? 'Not reported'}</b><span>File size</span><b>{typeof result.audioMetadata?.file_size_bytes === 'number' ? formatBytes(result.audioMetadata.file_size_bytes) : 'Not reported'}</b><span>Duration</span><b>{typeof result.audioMetadata?.duration_seconds === 'number' ? `${result.audioMetadata.duration_seconds.toFixed(2)} s` : 'Not reported'}</b><span>Original sample rate</span><b>{typeof result.audioMetadata?.sample_rate_hz === 'number' ? `${result.audioMetadata.sample_rate_hz.toLocaleString()} Hz` : 'Not reported'}</b><span>Original channels</span><b>{result.audioMetadata?.channel_count ?? 'Not reported'}</b><span>Prepared format</span><b>{result.audioMetadata?.prepared_encoding ?? 'Not reported'}</b><span>Prepared audio</span><b>{result.audioMetadata?.prepared_sample_rate_hz ? `${result.audioMetadata.prepared_sample_rate_hz.toLocaleString()} Hz · ${result.audioMetadata.prepared_channels ?? '?'} channel(s)` : 'Not reported'}</b><span>Model</span><b>{detection.provenance?.modelName ?? 'Not reported'}</b><span>Model version</span><b>{detection.modelVersion ?? 'Not reported'}</b><span>Device</span><b>{detection.provenance?.device ?? 'Not reported'}</b><span>Processing time</span><b>{typeof detection.processingTimeMs === 'number' ? `${detection.processingTimeMs.toFixed(1)} ms` : 'Not reported'}</b><span>Inference ID</span><code>{detection.provenance?.inferenceId ?? 'Not reported'}</code><span>Checkpoint SHA-256</span><code>{detection.provenance?.checkpointSha256 ?? 'Not reported'}</code></div>
          {detection.windowPredictions?.length ? <div className="window-diagnostics"><strong>Window predictions · actual backend scores</strong>{detection.windowPredictions.map((window) => <div className="window-score-row" key={window.windowIndex}><div><b>Window {window.windowIndex + 1}</b><span>{window.predictedClass.replace('_', ' ')}</span></div><div className="window-bar-track" title={`Bona fide ${score(window.bonaFideScore)}, spoof ${score(window.spoofScore)}`}><i style={{ width: score(window.spoofScore) }} /></div><small>Genuine {score(window.bonaFideScore)} · Spoof {score(window.spoofScore)}</small></div>)}</div> : null}</details></> : <div className="result-placeholder"><span className="result-placeholder-icon"><AudioLines size={23} /></span><strong>Your result will appear here</strong><p>Select an audio recording and start analysis. The interface never creates a sample prediction.</p></div>}
      </section>
    </div>
  </section>
}

function Score({ label, value }: { label: string; value?: number }) { return <div className="detection-score"><span>{label}</span><strong>{scoreText(value)}</strong></div> }
function scoreText(value?: number) { return typeof value === 'number' ? `${(value * 100).toFixed(2)}%` : '—' }
