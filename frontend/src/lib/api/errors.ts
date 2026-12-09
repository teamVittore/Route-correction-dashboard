import axios from 'axios'
import { isGateRejection } from '../../store/auth'

export type FriendlyError = {
  title: string
  message: string
  action?: 'reconnect' | 'retry' | 'none'
  status?: number
}

type Ctx = 'fix-stops' | 'download' | 'route-order' | 'generic'

/** Map API errors (see docs section 6) to plain-language messages with a next step. */
export function toFriendlyError(err: unknown, ctx: Ctx = 'generic'): FriendlyError {
  if (axios.isCancel(err)) return { title: 'Cancelled', message: 'The request was cancelled.', action: 'none' }
  if (!axios.isAxiosError(err)) {
    return { title: 'Something went wrong', message: err instanceof Error ? err.message : String(err), action: 'retry' }
  }
  const status = err.response?.status
  const detail = typeof err.response?.data === 'object' && err.response?.data && 'detail' in err.response.data
    ? String((err.response.data as { detail: unknown }).detail)
    : ''
  if (!err.response) {
    return {
      title: "Can't reach the server",
      message: 'Check the server URL and your network connection. If the API is on another domain, it must allow requests from this page (CORS) or be proxied.',
      action: 'reconnect',
    }
  }
  if (status === 401 && isGateRejection(err.response.data)) {
    return { status, title: 'Signed out', message: 'Your dashboard session ended. Reload the page and sign in again.', action: 'none' }
  }
  switch (status) {
    case 401:
      return { status, title: 'Your session token expired', message: 'Update JWT_TOKEN in frontend/.env (the dev server reloads it), or paste a new token in Connection settings.', action: 'reconnect' }
    case 400:
      if (ctx === 'fix-stops') return { status, title: 'The server rejected the request', message: detail || 'Check the Gemini API key and the starting route.', action: 'retry' }
      if (ctx === 'download') return { status, title: 'Invalid job ID', message: 'This download link is not valid.', action: 'none' }
      if (ctx === 'route-order') return { status, title: 'Invalid route data', message: 'The route, its stops or the Gemini key were not accepted. Check that the route has stops and the key is set.', action: 'reconnect' }
      break
    case 404:
      if (ctx === 'download') return { status, title: 'File expired', message: 'Output files are kept for 24 hours. Run the correction again to get a new file.', action: 'none' }
      if (ctx === 'route-order') return { status, title: 'No trip data for this route', message: 'The route was not found, or it has no completed trips yet.', action: 'none' }
      break
    case 422:
      if (ctx === 'route-order' && /gps|trip/i.test(detail)) return { status, title: 'Not enough GPS data', message: 'This route does not have enough recorded trips to validate its stop order yet.', action: 'none' }
      if (/token/i.test(detail)) return { status, title: 'Not signed in', message: 'Add your JWT token in Connection settings.', action: 'reconnect' }
      return { status, title: 'Request incomplete', message: detail || 'A required field was missing or malformed.', action: 'retry' }
    case 500:
      return { status, title: 'Server not configured', message: `${detail || 'GOOGLE_PLACES_API_KEY is not set on the server.'} This is set by the server operator; the dashboard cannot supply it.`, action: 'none' }
    case 502:
      return { status, title: 'AI service failed', message: `Gemini or Places rejected the request${detail ? ` (${detail})` : ''}. Check that your Gemini API key is valid and has quota.`, action: 'reconnect' }
    case 504:
      return {
        status,
        title: 'The server gateway timed out',
        message: ctx === 'fix-stops'
          ? 'This route takes longer than the proxy in front of the server allows (about a minute), even after retrying. Continue to retry it, or ask the server operator to raise the proxy read timeout for /api/route-correction/fix-stops.'
          : 'The proxy in front of the server stopped waiting. Try again, or ask the server operator to raise its read timeout.',
        action: 'retry',
      }
    case 503:
      return { status, title: 'Feature unavailable on the server', message: `${detail ? `Server says: ${detail}. ` : ''}The server is missing a dependency, the trip export module, or Firestore access. Other tools may still work.`, action: 'none' }
  }
  return { status, title: `Request failed (${status})`, message: detail || err.message, action: 'retry' }
}
