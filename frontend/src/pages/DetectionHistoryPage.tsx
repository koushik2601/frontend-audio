import { useEffect, useState } from 'react'
import { AlertCircle, CalendarDays, ChevronLeft, ChevronRight, Clock3, FileAudio2, History, Search, Trash2, X } from 'lucide-react'
import { api } from '../services/api'
import type { Authenticity, DetectionHistoryPage as HistoryPageData, DetectionHistoryRecord } from '../types'

const pageSize = 25
const formatTime = (value: string) => {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? value : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(parsed)
}
const score = (value: number) => `${(value * 100).toFixed(2)}%`

export default function DetectionHistoryPage() {
  const [rows, setRows] = useState<HistoryPageData>({ items: [], total: 0, limit: pageSize, offset: 0 })
  const [classification, setClassification] = useState<Authenticity | ''>('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [search, setSearch] = useState('')
  const [searchTerm, setSearchTerm] = useState('')
  const [offset, setOffset] = useState(0)
  const [reload, setReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selected, setSelected] = useState<DetectionHistoryRecord | null>(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [clearing, setClearing] = useState(false)

  useEffect(() => { const timer = window.setTimeout(() => { setSearch(searchTerm.trim()); setOffset(0) }, 250); return () => window.clearTimeout(timer) }, [searchTerm])
  useEffect(() => {
    let active = true
    setLoading(true); setError('')
    void api.history({ classification, date_from: dateFrom, date_to: dateTo, search, limit: pageSize, offset }).then((data) => { if (active) setRows(data) }).catch((cause: unknown) => { if (active) setError(cause instanceof Error ? cause.message : 'Detection history could not be loaded.') }).finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [classification, dateFrom, dateTo, search, offset, reload])

  const openReport = async (id: string) => {
    setDetailLoading(true); setError('')
    try { setSelected(await api.historyItem(id)) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Detection report could not be opened.') } finally { setDetailLoading(false) }
  }
  const remove = async (item: DetectionHistoryRecord) => {
    if (!window.confirm(`Delete the ${item.classification.replace('_', ' ')} detection from ${formatTime(item.timestamp_utc)}?`)) return
    setBusyId(item.detection_id); setError('')
    try { await api.deleteHistoryItem(item.detection_id); if (selected?.detection_id === item.detection_id) setSelected(null); setReload((value) => value + 1) } catch (cause) { setError(cause instanceof Error ? cause.message : 'Detection could not be deleted.') } finally { setBusyId(null) }
  }
  const clearAll = async () => {
    if (!rows.total || !window.confirm(`Delete all ${rows.total} detection history records? This cannot be undone.`)) return
    setClearing(true); setError('')
    try { await api.clearHistory(); setSelected(null); setOffset(0); setReload((value) => value + 1) } catch (cause) { setError(cause instanceof Error ? cause.message : 'History could not be cleared.') } finally { setClearing(false) }
  }
  const pageCount = Math.max(1, Math.ceil(rows.total / pageSize))
  const currentPage = Math.floor(offset / pageSize) + 1

  return <section className="detection-page history-page" aria-labelledby="history-heading">
    <header className="detection-header"><div><p className="detection-kicker">PERSISTENT LOCAL RECORDS</p><h1 id="history-heading">Detection history</h1><p className="detection-platform">Prediction metadata is stored in the backend SQLite database. Audio recordings are not retained.</p></div><button className="button button-danger" disabled={!rows.total || clearing} onClick={() => void clearAll()}><Trash2 size={15} />{clearing ? 'Clearing…' : 'Clear all'}</button></header>

    <section className="detection-panel history-filters" aria-label="Search and filter detection history">
      <label className="history-search"><Search size={16} /><input aria-label="Search detection history" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Search filename, model, source, or ID" /></label>
      <label><span>Classification</span><select value={classification} onChange={(event) => { setClassification(event.target.value as Authenticity | ''); setOffset(0) }}><option value="">All outcomes</option><option value="BONA_FIDE">BONA_FIDE</option><option value="SPOOF">SPOOF</option><option value="UNKNOWN">UNKNOWN</option></select></label>
      <label><span>From date</span><input type="date" value={dateFrom} max={dateTo || undefined} onChange={(event) => { setDateFrom(event.target.value); setOffset(0) }} /></label>
      <label><span>To date</span><input type="date" value={dateTo} min={dateFrom || undefined} onChange={(event) => { setDateTo(event.target.value); setOffset(0) }} /></label>
      <div className="history-total"><small>RECORDS</small><b>{rows.total}</b></div>
    </section>

    {error && <p role="alert" className="detection-error"><AlertCircle size={16} />{error}</p>}
    <section className="detection-panel history-table-wrap" aria-live="polite">
      {loading ? <div className="history-empty"><span className="progress-spinner" /><p>Loading saved detections…</p></div> : rows.items.length ? <><div className="history-table-scroll"><table className="history-table"><thead><tr><th>Detection</th><th>Date & time</th><th>Classification</th><th>Bona fide</th><th>Spoof</th><th>Confidence</th><th>Source</th><th>Report</th></tr></thead><tbody>{rows.items.map((item) => <tr key={item.detection_id}><td><code title={item.detection_id}>{item.detection_id.slice(0, 8)}</code></td><td>{formatTime(item.timestamp_utc)}</td><td><span className={`history-class class-${item.classification.toLowerCase()}`}>{item.classification.replace('_', ' ')}</span></td><td>{score(item.bona_fide_score)}</td><td>{score(item.spoof_score)}</td><td>{score(item.confidence)}</td><td><span className="history-source">{item.input_source === 'file_upload' ? <FileAudio2 size={13} /> : <History size={13} />}{item.input_source === 'file_upload' ? 'File' : 'Live mic'}</span></td><td><div className="history-actions"><button className="history-open" onClick={() => void openReport(item.detection_id)}>View</button><button className="history-delete" aria-label={`Delete detection ${item.detection_id}`} disabled={busyId === item.detection_id} onClick={() => void remove(item)}><Trash2 size={14} /></button></div></td></tr>)}</tbody></table></div><div className="history-pagination"><span>Showing {offset + 1}–{Math.min(offset + rows.items.length, rows.total)} of {rows.total}</span><div><button className="icon-button" aria-label="Previous page" disabled={offset === 0 || loading} onClick={() => setOffset(Math.max(0, offset - pageSize))}><ChevronLeft size={17} /></button><span>Page {currentPage} of {pageCount}</span><button className="icon-button" aria-label="Next page" disabled={offset + pageSize >= rows.total || loading} onClick={() => setOffset(offset + pageSize)}><ChevronRight size={17} /></button></div></div></> : <div className="history-empty"><span className="result-placeholder-icon"><History size={22} /></span><strong>No detection records found</strong><p>{search || classification || dateFrom || dateTo ? 'Adjust the search or filters and try again.' : 'Completed file and live detections will appear here.'}</p></div>}
    </section>

    {(selected || detailLoading) && <div className="history-modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) setSelected(null) }}><section className="history-report-modal" role="dialog" aria-modal="true" aria-labelledby="report-heading"><button className="icon-button history-modal-close" aria-label="Close report" onClick={() => setSelected(null)}><X size={17} /></button>{detailLoading ? <div className="history-empty"><span className="progress-spinner" /><p>Opening report…</p></div> : selected && <><p className="detection-kicker">DETECTION REPORT</p><h2 id="report-heading">{selected.classification.replace('_', ' ')}</h2><dl><dt>Detection ID</dt><dd>{selected.detection_id}</dd><dt>Date & time</dt><dd><CalendarDays size={13} /> {formatTime(selected.timestamp_utc)}</dd><dt>Input source</dt><dd>{selected.input_source.replace('_', ' ')}</dd>{selected.filename && <><dt>Filename</dt><dd>{selected.filename}</dd></>}<dt>Bona fide score</dt><dd>{score(selected.bona_fide_score)}</dd><dt>Spoof score</dt><dd>{score(selected.spoof_score)}</dd><dt>Confidence</dt><dd>{score(selected.confidence)}</dd><dt>Model version</dt><dd>{selected.model_version}</dd><dt>Processing duration</dt><dd><Clock3 size={13} /> {selected.processing_duration_ms.toFixed(1)} ms</dd></dl></>}</section></div>}
  </section>
}
