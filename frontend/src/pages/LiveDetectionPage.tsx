import { useCallback, useEffect, useRef, useState } from 'react'
import { AlertCircle, Mic, MicOff, Radio, ShieldAlert, Volume2, VolumeX } from 'lucide-react'
import { liveWebSocketUrl } from '../services/api'
import type { Authenticity, BackendStatus, LivePrediction } from '../types'

type Phase = 'idle' | 'requesting' | 'connecting' | 'streaming'
export default function LiveDetectionPage({ status, modelLoaded }: { status: BackendStatus; modelLoaded: boolean }) {
  const [phase, setPhase] = useState<Phase>('idle')
  const [error, setError] = useState('')
  const [durationSeconds, setDurationSeconds] = useState(0)
  const [latest, setLatest] = useState<LivePrediction | null>(null)
  const [voiceAlerts, setVoiceAlerts] = useState(() => localStorage.getItem('audio-voice-alerts') === 'true')
  const canvas = useRef<HTMLCanvasElement>(null)
  const analyser = useRef<AnalyserNode | null>(null)
  const stream = useRef<MediaStream | null>(null)
  const context = useRef<AudioContext | null>(null)
  const socket = useRef<WebSocket | null>(null)
  const worklet = useRef<AudioWorkletNode | null>(null)
  const source = useRef<MediaStreamAudioSourceNode | null>(null)
  const silentGain = useRef<GainNode | null>(null)
  const manuallyStopped = useRef(false)
  const phaseRef = useRef<Phase>('idle')
  const lastSpoken = useRef<Authenticity | null>(null)
  const voiceAlertsRef = useRef(voiceAlerts)

  const setCurrentPhase = useCallback((value: Phase) => { phaseRef.current = value; setPhase(value) }, [])
  const releaseResources = useCallback((tellServer: boolean) => {
    const currentSocket = socket.current
    if (currentSocket) {
      if (tellServer && currentSocket.readyState === WebSocket.OPEN) currentSocket.send(JSON.stringify({ type: 'stop' }))
      currentSocket.close(1000, 'Client stopped capture')
    }
    socket.current = null
    worklet.current?.port.close(); worklet.current?.disconnect(); worklet.current = null
    source.current?.disconnect(); source.current = null
    analyser.current?.disconnect(); analyser.current = null
    silentGain.current?.disconnect(); silentGain.current = null
    stream.current?.getTracks().forEach((track) => track.stop()); stream.current = null
    if (context.current && context.current.state !== 'closed') void context.current.close()
    context.current = null
    if ('speechSynthesis' in window) window.speechSynthesis.cancel()
  }, [])

  const stop = useCallback(() => {
    manuallyStopped.current = true
    releaseResources(true)
    setCurrentPhase('idle')
  }, [releaseResources, setCurrentPhase])

  const onServerMessage = useCallback((message: unknown) => {
    if (!message || typeof message !== 'object' || !('type' in message)) return
    const payload = message as Record<string, unknown>
    if (payload.type === 'error') { setError(typeof payload.detail === 'string' ? payload.detail : 'Live inference failed.'); stop(); return }
    if (payload.type !== 'prediction') return
    const value = payload as unknown as LivePrediction
    if (!['BONA_FIDE', 'SPOOF', 'UNKNOWN'].includes(value.classification) || !Number.isFinite(value.bona_fide_score) || !Number.isFinite(value.spoof_score) || !Number.isFinite(value.confidence)) {
      setError('The backend sent an invalid live prediction.'); stop(); return
    }
    setLatest(value)
    if (value.classification !== 'SPOOF') lastSpoken.current = value.classification
    if (voiceAlertsRef.current && value.classification === 'SPOOF' && lastSpoken.current !== 'SPOOF' && 'speechSynthesis' in window) {
      lastSpoken.current = 'SPOOF'
      worklet.current?.port.postMessage({ type: 'pause' })
      if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'pause' }))
      const utterance = new SpeechSynthesisUtterance('Potential spoof audio detected.')
      utterance.onend = () => {
        worklet.current?.port.postMessage({ type: 'resume' })
        if (socket.current?.readyState === WebSocket.OPEN) socket.current.send(JSON.stringify({ type: 'resume' }))
      }
      window.speechSynthesis.speak(utterance)
    }
  }, [stop])

  const start = async () => {
    if (phaseRef.current !== 'idle') return
    setError(''); setLatest(null); setDurationSeconds(0); lastSpoken.current = null; manuallyStopped.current = false
    if (status !== 'connected' || !modelLoaded) { setError('The backend model is not ready. Check the service status before starting a live session.'); return }
    if (!navigator.mediaDevices?.getUserMedia || !('AudioWorkletNode' in window)) { setError('This browser does not support microphone capture with AudioWorklet. Try a current version of Chrome, Edge, or Firefox.'); return }
    setCurrentPhase('requesting')
    try {
      const media = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: { ideal: 1 }, echoCancellation: true, noiseSuppression: false, autoGainControl: false } })
      stream.current = media
      const audioContext = new AudioContext()
      context.current = audioContext
      await audioContext.resume()
      await audioContext.audioWorklet.addModule('/audio-chunk-capture-processor.js')

      setCurrentPhase('connecting')
      const ws = new WebSocket(liveWebSocketUrl())
      socket.current = ws
      ws.binaryType = 'arraybuffer'
      const ready = await new Promise<{ sample_rate_hz: number }>((resolve, reject) => {
        const timeout = window.setTimeout(() => reject(new Error('The live backend did not become ready in time.')), 10_000)
        ws.onopen = () => ws.send(JSON.stringify({ type: 'start', sample_rate_hz: audioContext.sampleRate, channels: 1, encoding: 'float32le' }))
        ws.onerror = () => { window.clearTimeout(timeout); reject(new Error('Could not connect to live inference. Check the backend WebSocket endpoint.')) }
        ws.onmessage = (event) => {
          if (typeof event.data !== 'string') return
          let payload: Record<string, unknown>
          try { payload = JSON.parse(event.data) as Record<string, unknown> } catch { return }
          if (payload.type === 'ready') { window.clearTimeout(timeout); resolve({ sample_rate_hz: Number(payload.sample_rate_hz) }); return }
          if (payload.type === 'error') { window.clearTimeout(timeout); reject(new Error(typeof payload.detail === 'string' ? payload.detail : 'Live inference could not start.')) }
        }
      })
      if (ready.sample_rate_hz !== audioContext.sampleRate) throw new Error('The live backend acknowledged a different microphone sample rate.')
      ws.onmessage = (event) => { if (typeof event.data === 'string') { try { onServerMessage(JSON.parse(event.data)) } catch { setError('The live backend sent an unreadable message.') } } }
      ws.onerror = () => setError('The live inference connection encountered a network error.')
      ws.onclose = (event) => {
        if (!manuallyStopped.current && phaseRef.current !== 'idle') {
          setError(event.reason || 'The live inference connection closed.')
          releaseResources(false); setCurrentPhase('idle')
        }
      }

      const mediaSource = audioContext.createMediaStreamSource(media)
      const processor = new AudioWorkletNode(audioContext, 'audio-chunk-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' })
      const meter = audioContext.createAnalyser(); meter.fftSize = 1024
      const mute = audioContext.createGain(); mute.gain.value = 0
      mediaSource.connect(meter); mediaSource.connect(processor); processor.connect(mute); mute.connect(audioContext.destination)
      processor.port.onmessage = (event: MessageEvent<Float32Array>) => {
        const activeSocket = socket.current
        if (!activeSocket || activeSocket.readyState !== WebSocket.OPEN) return
        if (activeSocket.bufferedAmount > 512_000) { setError('The live connection is too slow to keep up. Stop and reconnect before continuing.'); stop(); return }
        const samples = event.data
        activeSocket.send(samples.buffer)
      }
      source.current = mediaSource; worklet.current = processor; analyser.current = meter; silentGain.current = mute
      setCurrentPhase('streaming')
    } catch (cause) {
      releaseResources(false); setCurrentPhase('idle')
      const name = cause instanceof DOMException ? cause.name : ''
      setError(name === 'NotAllowedError' || name === 'SecurityError' ? 'Microphone permission was denied. Allow microphone access in your browser settings and try again.' : name === 'NotFoundError' ? 'No microphone was found. Connect a microphone and retry.' : cause instanceof Error ? cause.message : 'Could not start microphone capture.')
    }
  }

  useEffect(() => {
    if (phase !== 'streaming') return
    const started = Date.now()
    const interval = window.setInterval(() => setDurationSeconds(Math.floor((Date.now() - started) / 1000)), 250)
    return () => window.clearInterval(interval)
  }, [phase])

  useEffect(() => {
    if (phase !== 'streaming' || !canvas.current || !analyser.current) return
    const ctx = canvas.current.getContext('2d')
    if (!ctx) return
    const values = new Uint8Array(analyser.current.fftSize)
    let frame = 0
    const draw = () => {
      const activeAnalyser = analyser.current
      const target = canvas.current
      if (!activeAnalyser || !target) return
      activeAnalyser.getByteTimeDomainData(values)
      ctx.clearRect(0, 0, target.width, target.height)
      ctx.beginPath(); ctx.lineWidth = 2; ctx.strokeStyle = '#C4A1FF'
      const step = target.width / values.length
      for (let index = 0; index < values.length; index += 1) {
        const x = index * step; const y = (values[index] / 255) * target.height
        if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y)
      }
      ctx.stroke(); frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [phase])

  useEffect(() => () => { manuallyStopped.current = true; releaseResources(true) }, [releaseResources])

  const toggleVoiceAlerts = (enabled: boolean) => { voiceAlertsRef.current = enabled; setVoiceAlerts(enabled); localStorage.setItem('audio-voice-alerts', String(enabled)) }
  const minutes = String(Math.floor(durationSeconds / 60)).padStart(2, '0')
  const seconds = String(durationSeconds % 60).padStart(2, '0')
  const label = phase === 'requesting' ? 'Requesting microphone' : phase === 'connecting' ? 'Connecting to model' : phase === 'streaming' ? 'Live · analyzing windows' : 'Ready to start'

  return <section className="detection-page live-page" aria-labelledby="live-heading">
    <header className="detection-header"><div><p className="detection-kicker">A.U.D.I.O · LIVE INFERENCE</p><h1 id="live-heading">Live voice detection</h1><p className="detection-platform">Mic audio is processed in short windows and never written to disk.</p></div><div className="model-connection" role="status"><span className={`status-dot ${status === 'connected' && modelLoaded ? 'connected' : status === 'checking' ? 'checking' : 'unavailable'}`} />{status === 'connected' && modelLoaded ? 'MODEL READY' : status === 'checking' ? 'CHECKING BACKEND' : 'MODEL UNAVAILABLE'}</div></header>

    <div className="detection-grid">
      <section className="detection-panel"><div className="panel-heading"><div><p className="detection-kicker">MICROPHONE INPUT</p><h2>Live capture</h2></div><span className={`recording-indicator${phase === 'streaming' ? ' active' : ''}`}><i />{phase === 'streaming' ? 'RECORDING' : 'MIC OFF'}</span></div>
        <div className="live-wave-wrap"><canvas ref={canvas} width={760} height={140} aria-label="Live microphone waveform" /><span className="live-wave-empty">{phase === 'streaming' ? '' : 'Waveform appears after you start the microphone'}</span></div>
        <div className="live-stats"><span><small>STATUS</small><b>{label}</b></span><span><small>ELAPSED</small><b>{minutes}:{seconds}</b></span><span><small>INPUT RATE</small><b>{context.current?.sampleRate.toLocaleString() ?? '—'} Hz</b></span></div>
        <button className={`button ${phase === 'streaming' ? 'button-danger' : 'button-primary'} live-control`} disabled={phase === 'requesting' || phase === 'connecting' || (phase === 'idle' && (!modelLoaded || status !== 'connected'))} onClick={() => phase === 'streaming' ? stop() : void start()}>{phase === 'streaming' ? <><MicOff size={16} /> Stop recording</> : <><Mic size={16} /> {phase === 'requesting' ? 'Allow microphone…' : phase === 'connecting' ? 'Connecting…' : 'Start recording'}</>}</button>
        <label className="voice-alert-setting"><input type="checkbox" checked={voiceAlerts} onChange={(event) => toggleVoiceAlerts(event.target.checked)} disabled={!('speechSynthesis' in window)} /><span className="voice-alert-icon">{voiceAlerts ? <Volume2 size={16} /> : <VolumeX size={16} />}</span><span><b>Voice alerts</b><small>Speak once when a new spoof classification appears; microphone frames pause during the announcement.</small></span></label>
        {error && <p role="alert" className="detection-error"><AlertCircle size={16} />{error}</p>}
      </section>

      <section className="detection-panel live-result-panel" aria-live="polite"><div className="panel-heading"><div><p className="detection-kicker">LATEST MODEL WINDOW</p><h2>Live detection result</h2></div>{phase === 'streaming' && <span className="live-processing"><i />{latest ? 'NEXT WINDOW PROCESSING' : 'WAITING FOR 2-SECOND WINDOW'}</span>}</div>
        {latest ? <><div className={`result-class result-${latest.classification.toLowerCase()}`}><span>CLASSIFICATION · WINDOW {latest.sequence}</span><strong>{latest.classification.replace('_', ' ')}</strong></div>{latest.classification === 'SPOOF' && <div className="live-spoof-warning"><ShieldAlert size={17} /><span>Potential spoof characteristics detected by the model. Verify through a trusted channel.</span></div>}<div className="detection-score-grid"><Score label="Bona fide score" value={latest.bona_fide_score} /><Score label="Spoof score" value={latest.spoof_score} /><Score label="Model confidence" value={latest.confidence} /></div><div className="live-detail-grid"><span>Window quality</span><b>{latest.audio_quality.status.replace(/_/g, ' ')}</b><span>Inference latency</span><b>{latest.inference_latency_ms.toFixed(1)} ms</b><span>Model</span><b>{latest.model_version}</b><span>History</span><b>{latest.history_saved ? 'Saved' : 'Not saved'}</b></div><p className="detection-honesty">Live results are experimental model estimates, not proof of identity or fraud.</p></> : <div className="result-placeholder"><span className="result-placeholder-icon"><Radio size={22} /></span><strong>Waiting for a complete audio window</strong><p>The backend starts inference after it receives enough microphone audio for its configured window. No prediction is shown before then.</p></div>}
      </section>
    </div>
  </section>
}

function Score({ label, value }: { label: string; value: number }) { return <div className="detection-score"><span>{label}</span><strong>{(value * 100).toFixed(2)}%</strong></div> }
