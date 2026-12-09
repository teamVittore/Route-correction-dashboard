import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LockKeyhole } from 'lucide-react'
import { useAuth } from '../../store/auth'
import { useSession } from '../../store/session'
import { Button } from '../../components/ui'

/** Renders the app only once the server says this browser is signed in (or needs no sign-in). */
export function AuthGate({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status)
  const check = useAuth((s) => s.check)
  useEffect(() => { void check() }, [check])
  if (status === 'checking') return null
  if (status === 'locked') return <SignIn />
  return <>{children}</>
}

function SignIn() {
  const login = useAuth((s) => s.login)
  const theme = useSession((s) => s.theme)
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!password || busy) return
    setBusy(true)
    const err = await login(password)
    setBusy(false)
    if (err) {
      setError(err)
      setPassword('')
      input.current?.focus()
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-[340px] rounded-[5px] border border-rule-strong px-7 py-8" data-testid="sign-in">
        <img src={theme === 'dark' ? '/brand/xplor-wordmark-light.png' : '/brand/xplor-wordmark-dark.png'} alt="Xplor" className="h-[22px] w-auto" />
        <p className="label mt-6 flex items-center gap-2"><LockKeyhole className="size-3.5" aria-hidden /> Route correction</p>
        <h1 className="cond mt-1.5 text-[26px] font-semibold leading-none text-ink">Sign in</h1>
        <label htmlFor="dash-password" className="mt-6 block text-[13px] text-ink-2">Dashboard password</label>
        <input
          ref={input}
          id="dash-password"
          type="password"
          inputMode="numeric"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError('') }}
          aria-invalid={!!error}
          aria-describedby={error ? 'dash-password-error' : undefined}
          className="mt-1.5 h-11 w-full rounded-[2px] border border-rule-strong bg-transparent px-3 font-mono text-[18px] tracking-[0.3em] text-ink outline-none focus:border-ink"
          data-testid="sign-in-password"
        />
        {error && <p id="dash-password-error" className="mt-2 text-[12.5px] text-bad" role="alert">{error}</p>}
        <Button type="submit" variant="primary" className="mt-5 w-full" loading={busy} disabled={!password}>
          Sign in
        </Button>
      </form>
    </main>
  )
}
