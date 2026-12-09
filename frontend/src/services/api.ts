import type { BackendHealth, DetectionHistoryPage, DetectionHistoryRecord, Authenticity } from '../types'

const baseUrl = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/$/, '') ?? ''
const routes = { health: '/api/health', analyze: '/api/analyze', history: '/api/history', live: '/api/live' } as const

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  if (!baseUrl) throw new Error('Backend URL is not configured. Set VITE_API_BASE_URL in frontend/.env.local.')
  let response: Response
  try { response = await fetch(`${baseUrl}${path}`, init) }
  catch { throw new Error('The A.U.D.I.O backend could not be reached.') }
  if (!response.ok) {
    let detail = `Backend request failed (${response.status}).`
    try { const body = await response.json() as { detail?: string }; if (body.detail) detail = body.detail } catch { /* Keep the status message. */ }
    throw new Error(detail)
  }
  return response.json() as Promise<T>
}

export const api = {
  async health(): Promise<BackendHealth> {
    const body = await request<{ status: string; model_loaded: boolean; device?: string | null; model?: BackendHealth['model']; error?: string | null }>(routes.health)
    return { status: body.status === 'online' ? 'connected' : 'unavailable', modelLoaded: body.model_loaded, device: body.device, model: body.model, error: body.error }
  },
  async history(filters: { classification?: Authenticity | ''; date_from?: string; date_to?: string; search?: string; limit?: number; offset?: number } = {}): Promise<DetectionHistoryPage> {
    const query = new URLSearchParams()
    for (const [key, value] of Object.entries(filters)) if (value !== undefined && value !== '') query.set(key, String(value))
    const encoded = query.toString()
    return request<DetectionHistoryPage>(`${routes.history}${encoded ? `?${encoded}` : ''}`)
  },
  historyItem(detectionId: string): Promise<DetectionHistoryRecord> {
    return request<DetectionHistoryRecord>(`${routes.history}/${encodeURIComponent(detectionId)}`)
  },
  deleteHistoryItem(detectionId: string): Promise<{ deleted: boolean; detection_id: string }> {
    return request(`${routes.history}/${encodeURIComponent(detectionId)}`, { method: 'DELETE' })
  },
  clearHistory(): Promise<{ deleted: number }> {
    return request(routes.history, { method: 'DELETE' })
  },
  analyze(file: File, onProgress?: (percent: number) => void): Promise<unknown> {
    if (!baseUrl) return Promise.reject(new Error('Backend URL is not configured. Set VITE_API_BASE_URL in frontend/.env.local.'))
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      xhr.open('POST', `${baseUrl}${routes.analyze}`)
      xhr.upload.onprogress = (event) => { if (event.lengthComputable) onProgress?.(Math.round(event.loaded / event.total * 100)) }
      xhr.onerror = () => reject(new Error('The A.U.D.I.O backend could not be reached.'))
      xhr.onload = () => {
        let body: unknown
        try { body = JSON.parse(xhr.responseText) } catch { body = null }
        if (xhr.status < 200 || xhr.status >= 300) {
          const detail = body && typeof body === 'object' && 'detail' in body && typeof body.detail === 'string' ? body.detail : `Backend request failed (${xhr.status}).`
          reject(new Error(detail)); return
        }
        resolve(body)
      }
      const form = new FormData(); form.append('file', file, file.name); xhr.send(form)
    })
  },
}

export const backendRoutes = routes

export function liveWebSocketUrl(): string {
  if (!baseUrl) throw new Error('Backend URL is not configured. Set VITE_API_BASE_URL in frontend/.env.local.')
  const url = new URL(`${baseUrl}${routes.live}`)
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  return url.toString()
}
