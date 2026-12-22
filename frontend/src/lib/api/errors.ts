import axios from 'axios'
import { authToken, SIGNED_OUT_MESSAGE } from '../../store/auth'

export type FriendlyError = {
  title: string
  message: string
  action?: 'reconnect' | 'retry' | 'none'
  status?: number
}

type Ctx = 'fix-stops' | 'download' | 'route-order' | 'potential-stops' | 'generic'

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
  if (status === 401 && authToken()) {
    return { status, title: 'Sign-in not accepted', message: SIGNED_OUT_MESSAGE, action: 'none' }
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
      if (ctx === 'potential-stops' && /^not found$/i.test(detail)) return { status, title: 'Endpoint not on this server', message: 'The server answering does not have /potential-stops. In development it is sent to VITE_API_BASE_URL: check that it points at a server with the new backend code.', action: 'none' }
      if (ctx === 'potential-stops' && /no completed trips/i.test(detail)) return { status, title: 'No completed trips', message: 'The route exists, but no completed trip on it has been recorded in the last 60 trip dates, so there is no GPS data to look for stops in.', action: 'none' }
      if (ctx === 'potential-stops' && /route not found/i.test(detail)) return { status, title: 'Route not found', message: 'The server has no route with this ID.', action: 'none' }
      if (ctx === 'route-order' || ctx === 'potential-stops') return { status, title: 'No trip data for this route', message: 'The route was not found, or it has no completed trips yet.', action: 'none' }
      break
    case 422:
      if (ctx === 'route-order' && /gps|trip/i.test(detail)) return { status, title: 'Not enough GPS data', message: 'This route does not have enough recorded trips to validate its stop order yet.', action: 'none' }
      if (ctx === 'potential-stops' && /polyline/i.test(detail)) return { status, title: 'Route has no plotted line', message: 'New stops are checked against the route\'s plotted polyline. Upload one for this route in the plotted-routes upload first.', action: 'none' }
      if (ctx === 'potential-stops' && /gps|trip/i.test(detail)) return { status, title: 'Not enough GPS data', message: 'None of the recent trips on this route recorded enough GPS points to find stops.', action: 'none' }
      if (/token/i.test(detail)) return { status, title: 'Not signed in', message: 'Add your JWT token in Connection settings.', action: 'reconnect' }
      return { status, title: 'Request incomplete', message: detail || 'A required field was missing or malformed.', action: 'retry' }
    case 500:
      return { status, title: 'Server not configured', message: `${detail || 'GOOGLE_PLACES_API_KEY is not set on the server.'} This is set by the server operator; the dashboard cannot supply it.`, action: 'none' }
    case 502:
      if (ctx === 'potential-stops') return { status, title: 'Stop detection failed', message: `The server could not analyse this route${detail ? ` (${detail})` : ''}. Try again; if it keeps failing, check the server log.`, action: 'retry' }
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
    case 409:
      if (ctx === 'potential-stops') return { status, title: 'Trips not found on the GPS source', message: detail || 'The server reads trips from one database and GPS from a server that uses another.', action: 'none' }
      break
    case 503:
      if (ctx === 'potential-stops' && /firestore/i.test(detail)) return { status, title: 'Firebase not reachable', message: `The server cannot read GPS trails from Firebase. ${detail}`, action: 'none' }
      return { status, title: 'Feature unavailable on the server', message: `${detail ? `Server says: ${detail}. ` : ''}The server is missing a dependency, the trip export module, or Firestore access. Other tools may still work.`, action: 'none' }
  }
  return { status, title: `Request failed (${status})`, message: detail || err.message, action: 'retry' }
}
