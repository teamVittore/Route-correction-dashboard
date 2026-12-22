import { useState } from 'react'
import { Eye, EyeOff, FlaskConical, KeyRound, Server, ShieldCheck, X } from 'lucide-react'
import { useSession } from '../../store/session'
import type { MockScenario } from '../../lib/mock/server'
import { Modal } from '../../components/Modal'
import { Button, Field, Segmented } from '../../components/ui'

const SCENARIOS: { value: MockScenario; label: string; hint: string }[] = [
  { value: 'normal', label: 'Normal', hint: 'Everything works.' },
  { value: 'expired-token', label: 'Expired token', hint: 'Every call returns 401.' },
  { value: 'gemini-rejected', label: 'Gemini rejects key', hint: 'Processing calls return 502.' },
  { value: 'no-trips', label: 'No trip data', hint: 'Stop order checks and new-stop scans return 404.' },
  { value: 'rate-limited', label: 'Gemini rate limit', hint: 'Every other Fix Stops call makes no progress and reports a 429 quota error, like the free tier.' },
  { value: 'gateway-timeout', label: 'Gateway timeouts', hint: 'Every other Fix Stops call returns 504, like a proxy giving up after a minute.' },
]

export function ConnectSheet() {
  const s = useSession()
  const close = () => s.set({ connectOpen: false })
  return (
    <Modal open={s.connectOpen} onClose={close} label="Connection settings" variant="sheet" className="h-full w-full max-w-[420px]">
      <div className="flex items-start justify-between border-b border-rule px-6 py-5">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-mark">Connection</p>
          <h2 className="text-lg font-semibold text-ink">Server & keys</h2>
        </div>
        <button onClick={close} className="rounded-[2px] p-1.5 text-ink-3 hover:bg-mark-soft hover:text-ink" aria-label="Close connection settings"><X className="size-5" /></button>
      </div>

      <div className="scroll-area flex-1 space-y-6 px-6 py-5">
        <div>
          <p className="mb-2 text-[13px] font-medium text-ink">Fix stops &amp; stop order API</p>
          <Segmented
            label="Fix stops and stop order API"
            value={s.mock ? 'mock' : 'live'}
            onChange={(v) => s.set({ mock: v === 'mock' })}
            options={[
              { value: 'mock', label: 'Simulated', icon: <FlaskConical className="size-3.5" /> },
              { value: 'live', label: 'Live server', icon: <Server className="size-3.5" /> },
            ]}
          />
          <p className="mt-2 text-xs leading-relaxed text-ink-3">
            {s.mock
              ? 'Fix stops and stop order run against a simulator in your browser, with the same responses and errors as the real API. Route and stop data still comes from the database.'
              : `Scans and order checks call the Route Correction API${s.dev?.apiHost ? ` at ${s.dev.apiHost}` : ''}.`}
          </p>
        </div>

        {s.mock ? (
          <div>
            <label htmlFor="scenario" className="mb-1.5 block text-[13px] font-medium text-ink">Simulated scenario</label>
            <select
              id="scenario"
              value={s.scenario}
              onChange={(e) => s.set({ scenario: e.target.value as MockScenario })}
              className="h-10 w-full rounded-[2px] border border-rule bg-paper-2 px-3 text-sm text-ink outline-none focus:border-mark [&>option]:bg-paper"
            >
              {SCENARIOS.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
            </select>
            <p className="mt-1.5 text-xs text-ink-3">{SCENARIOS.find((x) => x.value === s.scenario)?.hint}</p>
          </div>
        ) : (
          <div className="space-y-4">
            {s.dev && (
              <ul className="space-y-1 border-l-2 border-ok py-1 pl-3 text-xs text-ink-2" data-testid="dev-keys">
                <li>{s.dev.hasJwt ? '✓ JWT_TOKEN' : '✗ JWT_TOKEN missing'} from frontend/.env</li>
                <li>{s.dev.hasGemini ? '✓ GEMINI_API_KEY' : '✗ GEMINI_API_KEY missing'} from frontend/.env</li>
                <li className="text-ink-3">Added by the dev server; they never reach this page. Fields below override them.</li>
              </ul>
            )}
            <Field
              label="Server URL"
              placeholder="https://your-server"
              value={s.baseUrl}
              onChange={(e) => s.set({ baseUrl: e.target.value.trim() })}
              hint="Leave empty to go through the dev server (VITE_API_BASE_URL for scans, VITE_DB_TARGET for route data)."
              inputMode="url"
              autoComplete="off"
            />
            {s.baseUrl && !/^https:\/\//i.test(s.baseUrl) && !/^http:\/\/(localhost|127\.0\.0\.1)/i.test(s.baseUrl) && (
              <p className="-mt-2 text-xs text-bad">Use HTTPS: the Gemini key travels in the request body.</p>
            )}
            <SecretField label={s.dev?.hasJwt ? "JWT token (optional override)" : "JWT token"} value={s.token} onChange={(v) => s.set({ token: v })} hint="Sent in the token header on every request." />
            <SecretField label={s.dev?.hasGemini ? "Gemini API key (optional override)" : "Gemini API key"} value={s.apiKey} onChange={(v) => s.set({ apiKey: v })} hint="Sent in the request body for Fix Stops and Stop Order." />
          </div>
        )}

        <div className="rounded-[2px] border border-rule bg-paper-2 p-4 text-xs leading-relaxed text-ink-2">
          <p className="mb-1.5 flex items-center gap-1.5 font-semibold text-ink"><ShieldCheck className="size-4 text-ok" />How keys are handled</p>
          <ul className="list-disc space-y-1 pl-4">
            <li>Keys from frontend/.env stay in the dev server. Keys typed here live in this tab's memory only and are gone when you reload.</li>
            <li>The Google Places key is configured on the server and never reaches your browser.</li>
          </ul>
        </div>
      </div>

      <div className="flex gap-2 border-t border-rule px-6 py-4">
        {!s.mock && <Button variant="ghost" onClick={s.clearSecrets}>Clear keys</Button>}
        <Button variant="primary" className="flex-1" onClick={close} data-testid="connect-done">Done</Button>
      </div>
    </Modal>
  )
}

function SecretField({ label, value, onChange, hint }: { label: string; value: string; onChange: (v: string) => void; hint: string }) {
  const [show, setShow] = useState(false)
  return (
    <Field
      label={label}
      type={show ? 'text' : 'password'}
      value={value}
      onChange={(e) => onChange(e.target.value.trim())}
      hint={hint}
      autoComplete="off"
      spellCheck={false}
      trailing={
        <span className="flex items-center gap-1 pr-1.5">
          {value && <KeyRound className="size-3.5 text-ok" aria-label="Set" />}
          <button type="button" onClick={() => setShow((x) => !x)} className="rounded-[2px] p-1.5 text-ink-3 hover:text-ink" aria-label={show ? `Hide ${label}` : `Show ${label}`}>
            {show ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
          </button>
        </span>
      }
    />
  )
}
