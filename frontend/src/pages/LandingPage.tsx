import { Activity, ArrowDown, ArrowRight, AudioLines, Check, Cpu, FileAudio2, Fingerprint, History, LockKeyhole, Radio, Shield, Sparkles, Waves } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { Link } from 'react-router-dom'
import AudioAnalysisPage from './AudioAnalysisPage'
import type { AnalysisViewResult, BackendHealth, BackendStatus } from '../types'

type AnalysisProps = ComponentProps<typeof AudioAnalysisPage>
type Props = { status: BackendStatus; modelLoaded: boolean; health: BackendHealth | null; latestAnalysis: AnalysisViewResult | null; analysisProps: AnalysisProps }

export function LandingPage({ status, modelLoaded, health, latestAnalysis, analysisProps }: Props) {
  const backendLabel = status === 'checking' ? 'Checking local service' : status === 'unavailable' ? 'Backend offline' : modelLoaded ? 'Model ready · inference unverified' : 'Backend online · model unavailable'
  return <main className="landing-page">
    <section className="landing-hero" id="home">
      <div className="hero-atmosphere" aria-hidden="true"><div className="hero-moon" /><div className="hero-ridge ridge-back" /><div className="hero-ridge ridge-front" /><div className="hero-haze" /></div>
      <div className="hero-content"><span className="hero-eyebrow"><Sparkles size={14} /> AI-POWERED VOICE AUTHENTICITY DETECTION</span>
        <h1>Can You Trust<br />What You <em>Hear?</em></h1>
        <p>Explore a local AI model that analyzes audio recordings and estimates whether speech is bona fide or spoofed.</p>
        <div className="hero-ctas"><Link to="/analysis" className="hero-button">Analyze your audio <ArrowRight size={17} /></Link><a href="#how-it-works" className="hero-secondary">Explore how it works <ArrowDown size={15} /></a></div>
        <div className="hero-footnote"><LockKeyhole size={13} /> Your file is sent to the configured local backend only after you start analysis.</div>
      </div>
      <a className="scroll-cue" href="#intro" aria-label="Scroll to introduction"><span /> Scroll to explore</a>
      <div className="hero-health" role="status"><span className={`status-dot ${status}`} /><span><small>LOCAL MODEL STATUS</small><b>{backendLabel}</b></span></div>
    </section>

    <section className="intro-section" id="intro"><div className="section-wrap intro-grid"><div><span className="section-eyebrow">A MORE CAREFUL LISTEN</span><h2>Understand the signal.<br /><em>Keep the human in control.</em></h2></div><p>A.U.D.I.O runs a locally configured voice anti-spoofing checkpoint through a file analysis API. It returns model scores and technical details to support review—not a verified identity or a verdict.</p></div></section>

    <section className="feature-section" id="features"><div className="section-wrap"><div className="section-heading"><span className="section-eyebrow">BUILT AROUND REAL INFERENCE</span><h2>Voice analysis, made <em>clear.</em></h2><p>Every result shown here comes from the connected backend response.</p></div>
      <div className="feature-grid">
        <Feature icon={<AudioLines />} title="Model based detection">Submit a recording to the existing trained checkpoint through the FastAPI service.</Feature>
        <Feature icon={<FileAudio2 />} title="Supported audio files">Upload M4A, WAV, FLAC, MP3, OGG, or AIFF recordings up to 50 MB.</Feature>
        <Feature icon={<Fingerprint />} title="Three outcomes">See the returned BONA_FIDE, SPOOF, or UNKNOWN classification.</Feature>
        <Feature icon={<Waves />} title="Actual model scores">Review bona fide and spoof scores, confidence, and any returned window predictions.</Feature>
        <Feature icon={<Cpu />} title="Model status">Check API availability separately from checkpoint availability, plus device and version.</Feature>
        <Feature icon={<Radio />} title="Live microphone analysis">Stream microphone windows to the same loaded checkpoint after granting browser permission.</Feature>
        <Feature icon={<History />} title="Persistent detection history">Review and manage saved prediction metadata; recordings themselves are not retained.</Feature>
        <Feature icon={<Shield />} title="Human review">Treat output as an experimental estimate. It is not proof of identity or fraud.</Feature>
      </div>
    </div></section>

    <section className="steps-section" id="how-it-works"><div className="section-wrap"><div className="section-heading"><span className="section-eyebrow">HOW IT WORKS</span><h2>Three steps. <em>One careful review.</em></h2></div><div className="steps-grid">
      <Step number="01" icon={<FileAudio2 />} title="Choose a recording">Select or drop a supported audio file. Nothing is uploaded until you start analysis.</Step>
      <Step number="02" icon={<Activity />} title="Run local inference">The backend validates and converts the recording, then sends it to the loaded checkpoint.</Step>
      <Step number="03" icon={<Check />} title="Review the estimate">Inspect the classification, scores, and available diagnostics before making any decision.</Step>
    </div></div></section>

    <section className="analysis-section" id="analyze"><div className="section-wrap"><div className="section-heading analysis-intro"><span className="section-eyebrow">PRIVATE FILE ANALYSIS</span><h2>Bring an audio file.<br /><em>Get a model estimate.</em></h2><p>Choose a file below. The app will wait for your explicit action before sending it to the local API.</p></div>
      <AudioAnalysisPage {...analysisProps} />
    </div></section>

    {latestAnalysis?.detection.status === 'AVAILABLE' && <section className="latest-result"><div><span className="section-eyebrow">LATEST INFERENCE</span><h2>{latestAnalysis.detection.authenticity.replace('_', ' ')}</h2><p>Result from the current analysis session. Model outputs remain estimates.</p></div><div className="latest-scores"><span>Bona fide <b>{((latestAnalysis.detection.bonaFideScore ?? 0) * 100).toFixed(1)}%</b></span><span>Spoof <b>{((latestAnalysis.detection.spoofScore ?? 0) * 100).toFixed(1)}%</b></span></div></section>}

    <section className="about-section" id="about"><div className="section-wrap about-grid"><div><span className="section-eyebrow">ABOUT A.U.D.I.O</span><h2>Experimental by design.<br /><em>Transparent by default.</em></h2></div><div><p>The repository describes a locally trained LFCC and CNN detector. Its evaluation is pending an independent untouched test split, so its predictions are not independently accuracy validated.</p><p>The API processes files in temporary storage and removes them after analysis. Detection history stores prediction metadata only; raw recordings are not retained.</p></div></div><div className="model-info-strip"><span className={`status-dot ${status === 'connected' && modelLoaded ? 'connected' : status === 'checking' ? 'checking' : 'unavailable'}`} /><div><small>BACKEND</small><b>{status === 'connected' ? 'Online' : status === 'checking' ? 'Checking' : 'Offline'}</b></div><div><small>CHECKPOINT</small><b>{health?.model?.name ?? (modelLoaded ? 'Loaded' : 'Unavailable')}</b></div><div><small>VERSION</small><b>{health?.model?.version ?? 'Not reported'}</b></div><div><small>DEVICE</small><b>{health?.device ?? 'Not reported'}</b></div>{health?.error && <p>{health.error}</p>}</div></section>

    <section className="privacy-section" id="privacy"><div className="privacy-card"><LockKeyhole size={19} /><div><strong>Privacy & limitations</strong><p>File audio is sent only after you choose Analyze; live audio streams only while a microphone session is active. The backend stores prediction metadata in local SQLite, never raw audio. Scores are experimental estimates, not validated fraud probabilities; do not use them alone to deny access, block a call, or make another high impact decision.</p></div></div></section>
  </main>
}

function Feature({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) { return <article className="feature-card"><span className="feature-icon">{icon}</span><h3>{title}</h3><p>{children}</p></article> }
function Step({ number, icon, title, children }: { number: string; icon: ReactNode; title: string; children: ReactNode }) { return <article className="step-card"><div className="step-top"><span>{number}</span><i>{icon}</i></div><h3>{title}</h3><p>{children}</p></article> }
