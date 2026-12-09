import { useEffect, useRef, useState, type ReactNode } from 'react'
import { LockKeyhole } from 'lucide-react'
import { useAuth } from '../../store/auth'
import { useSession } from '../../store/session'
import { Button } from '../../components/ui'

/** Renders the app only once this tab is signed in (or sign-in is turned off). */
export function AuthGate({ children }: { children: ReactNode }) {
  const status = useAuth((s) => s.status)
  if (status === 'locked') return <SignIn />
  return <>{children}</>
}

const field = 'mt-1.5 h-10 w-full rounded-[2px] border border-rule-strong bg-transparent px-3 text-[14px] text-ink outline-none focus:border-ink'

function SignIn() {
  const login = useAuth((s) => s.login)
  const theme = useSession((s) => s.theme)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const passwordRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark')
  }, [theme])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!email.trim() || !password || busy) return
    setBusy(true)
    const err = await login(email, password)
    setBusy(false)
    if (err) {
      setError(err)
      setPassword('')
      passwordRef.current?.focus()
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-paper px-4">
      <form onSubmit={(e) => void submit(e)} className="w-full max-w-[360px] rounded-[5px] border border-rule-strong px-7 py-8" data-testid="sign-in">
        <img src={theme === 'dark' ? '/brand/xplor-wordmark-light.png' : '/brand/xplor-wordmark-dark.png'} alt="Xplor" className="h-[22px] w-auto" />
        <p className="label mt-6 flex items-center gap-2"><LockKeyhole className="size-3.5" aria-hidden /> Route correction</p>
        <h1 className="cond mt-1.5 text-[26px] font-semibold leading-none text-ink">Sign in</h1>

        <label htmlFor="sign-in-email" className="mt-6 block text-[13px] text-ink-2">Email</label>
        <input
          id="sign-in-email"
          type="email"
          autoComplete="username"
          autoFocus
          value={email}
          onChange={(e) => { setEmail(e.target.value); setError('') }}
          className={field}
          data-testid="sign-in-email"
        />

        <label htmlFor="sign-in-password" className="mt-4 block text-[13px] text-ink-2">Password</label>
        <input
          ref={passwordRef}
          id="sign-in-password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => { setPassword(e.target.value); setError('') }}
          aria-invalid={!!error}
          aria-describedby={error ? 'sign-in-error' : undefined}
          className={field}
          data-testid="sign-in-password"
        />

        {error && <p id="sign-in-error" className="mt-3 text-[12.5px] leading-snug text-bad" role="alert">{error}</p>}
        <Button type="submit" variant="primary" className="mt-5 w-full" loading={busy} disabled={!email.trim() || !password}>
          Sign in
        </Button>
      </form>
    </main>
  )
}
