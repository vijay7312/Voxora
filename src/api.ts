import type { Campaign, Student } from './data'

export type TokenGetter = () => Promise<string | null>

export type DashboardData = {
  students: Student[]
  campaigns: Campaign[]
  uploads: { file: string; date: string; count: number; status: string }[]
}

const apiUrl = import.meta.env.VITE_NEON_FUNCTION_URL?.replace(/\/+$/, '') ?? ''

const isProductionOrigin = typeof window !== 'undefined'
  && !['localhost', '127.0.0.1'].includes(window.location.hostname)

export const isNeonApiConfigured = Boolean(apiUrl) || isProductionOrigin

export async function apiRequest<T>(
  path: string,
  getToken: TokenGetter,
  init: RequestInit = {},
): Promise<T> {
  if (!apiUrl && typeof window !== 'undefined' && ['localhost', '127.0.0.1'].includes(window.location.hostname)) {
    throw new Error('Neon API URL is not configured.')
  }

  const token = await getToken()
  if (!token) throw new Error('Your Clerk session is unavailable. Sign in again.')

  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }

  const response = await fetch(`${apiUrl}${path}`, { ...init, headers })
  if (!response.ok) {
    let message = `Neon API request failed (${response.status}).`
    try {
      const body: unknown = await response.json()
      if (typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string') {
        message = body.error
      }
    } catch {
      // Keep the HTTP status message when the server does not return JSON.
    }
    throw new Error(message)
  }

  return response.json() as Promise<T>
}
