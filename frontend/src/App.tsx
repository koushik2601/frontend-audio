import { useEffect, useState } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { Shell } from './components/Shell'
import { LandingPage } from './pages/LandingPage'
import AudioAnalysisPage from './pages/AudioAnalysisPage'
import LiveDetectionPage from './pages/LiveDetectionPage'
import DetectionHistoryPage from './pages/DetectionHistoryPage'
import { api } from './services/api'
import type { AnalysisViewResult, BackendHealth, BackendStatus } from './types'

export default function App() {
  const [status, setStatus] = useState<BackendStatus>('checking')
  const [health, setHealth] = useState<BackendHealth | null>(null)
  const [latestAnalysis, setLatestAnalysis] = useState<AnalysisViewResult | null>(null)
  useEffect(() => {
    let active = true
    const refresh = () => { void api.health().then((result) => { if (active) { setHealth(result); setStatus(result.status) } }).catch(() => { if (active) { setHealth(null); setStatus('unavailable') } }) }
    refresh()
    const timer = window.setInterval(refresh, 15_000)
    return () => { active = false; window.clearInterval(timer) }
  }, [])
  const analysisProps = { status, modelLoaded: health?.modelLoaded ?? false, modelError: health?.error ?? null, onResult: setLatestAnalysis }
  return <Routes><Route element={<Shell status={status} modelLoaded={health?.modelLoaded ?? false} />}>
    <Route index element={<LandingPage status={status} modelLoaded={health?.modelLoaded ?? false} health={health} latestAnalysis={latestAnalysis} analysisProps={analysisProps} />} />
    <Route path="analysis" element={<main className="analysis-route"><AudioAnalysisPage {...analysisProps} /></main>} />
    <Route path="live" element={<main className="analysis-route"><LiveDetectionPage status={status} modelLoaded={health?.modelLoaded ?? false} /></main>} />
    <Route path="history" element={<main className="analysis-route"><DetectionHistoryPage /></main>} />
    <Route path="*" element={<Navigate to="/" replace />} />
  </Route></Routes>
}
