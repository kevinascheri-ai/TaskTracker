'use client'

import { useState } from 'react'
import { getSupabase } from '@/lib/supabase'
import { MicIcon } from './icons'

type Mode = 'signin' | 'signup' | 'link'

export function AuthScreen() {
  const [mode, setMode] = useState<Mode>('signin')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setError('')
    setNotice('')
    if (!email || (mode !== 'link' && !password)) { setError('Enter your email' + (mode === 'link' ? '' : ' and password')); return }
    setPending(true)
    const auth = getSupabase().auth
    try {
      if (mode === 'signin') {
        const { error } = await auth.signInWithPassword({ email, password })
        if (error) throw error
      } else if (mode === 'signup') {
        if (password.length < 6) throw new Error('Use at least 6 characters for the password')
        const { data, error } = await auth.signUp({ email, password, options: { emailRedirectTo: window.location.origin } })
        if (error) throw error
        if (!data.session) setNotice('Check your email to confirm, then come back and sign in.')
      } else {
        const { error } = await auth.signInWithOtp({ email, options: { emailRedirectTo: window.location.origin, shouldCreateUser: false } })
        if (error) throw error
        setNotice('Check your email for a sign-in link. Open it on this device.')
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong')
    } finally {
      setPending(false)
    }
  }

  return (
    <>
      <div className="scene" aria-hidden="true" />
      <main className="auth">
        <div className="auth-mark"><MicIcon /></div>
        <h1>Up next</h1>
        <p className="meta">Say what&apos;s on your plate. It sorts itself.</p>
        <form className="auth-card glass" onSubmit={submit}>
          <label className="field">
            <span>Email</span>
            <input id="email" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {mode !== 'link' && (
            <label className="field">
              <span>Password</span>
              <input id="password" type="password" autoComplete={mode === 'signup' ? 'new-password' : 'current-password'} value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          )}
          {error && <p className="auth-msg err">{error}</p>}
          {notice && <p className="auth-msg">{notice}</p>}
          <button className="pill go wide" type="submit" disabled={pending}>
            {pending ? 'One sec…' : mode === 'signin' ? 'Sign in' : mode === 'signup' ? 'Create account' : 'Email me a link'}
          </button>
          <div className="auth-alt">
            {mode !== 'signin' && <button type="button" onClick={() => setMode('signin')}>Sign in with password</button>}
            {mode !== 'link' && <button type="button" onClick={() => setMode('link')}>Email me a sign-in link</button>}
            {mode !== 'signup' && <button type="button" onClick={() => setMode('signup')}>Create an account</button>}
          </div>
        </form>
      </main>
    </>
  )
}
