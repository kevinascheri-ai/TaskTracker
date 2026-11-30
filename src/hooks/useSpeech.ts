'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

// Minimal typing for the Web Speech API (prefixed in Safari)
type Recognition = {
  continuous: boolean
  interimResults: boolean
  lang: string
  start: () => void
  stop: () => void
  abort: () => void
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null
  onerror: ((e: { error: string }) => void) | null
  onend: (() => void) | null
  onstart: (() => void) | null
}

export type SpeechSupport = 'yes' | 'no' | 'standalone' | 'unknown'

function getCtor(): (new () => Recognition) | null {
  if (typeof window === 'undefined') return null
  const w = window as unknown as Record<string, unknown>
  return (w.SpeechRecognition || w.webkitSpeechRecognition || null) as (new () => Recognition) | null
}

function isIOSStandalone() {
  if (typeof window === 'undefined') return false
  const ios = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
  const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as unknown as { standalone?: boolean }).standalone === true
  return ios && standalone
}

// Join results, collapsing the cumulative repeats iOS Safari sometimes sends
function joinResults(results: ArrayLike<ArrayLike<{ transcript: string }>>) {
  const out: string[] = []
  for (let i = 0; i < results.length; i++) {
    const p = (results[i][0]?.transcript || '').trim()
    if (!p) continue
    const last = out[out.length - 1]
    if (last && p.toLowerCase().startsWith(last.toLowerCase())) out[out.length - 1] = p
    else if (!last || !last.toLowerCase().endsWith(p.toLowerCase())) out.push(p)
  }
  return out.join(' ')
}

interface Handlers {
  onText: (text: string) => void
  onEnd: (text: string, stoppedByUser: boolean) => void
  onError: (code: string) => void
}

export function useSpeech(handlers: Handlers) {
  const [support, setSupport] = useState<SpeechSupport>('unknown')
  const [listening, setListening] = useState(false)
  const rec = useRef<Recognition | null>(null)
  const text = useRef('')
  const userStopped = useRef(false)
  const h = useRef(handlers)
  h.current = handlers

  useEffect(() => {
    setSupport(isIOSStandalone() ? 'standalone' : getCtor() ? 'yes' : 'no')
  }, [])

  // Must be called straight from a tap so Safari allows the mic
  const start = useCallback(() => {
    const Ctor = getCtor()
    if (!Ctor || rec.current) return false
    const r = new Ctor()
    r.continuous = true
    r.interimResults = true
    r.lang = navigator.language || 'en-US'
    text.current = ''
    userStopped.current = false
    r.onresult = (e) => {
      text.current = joinResults(e.results)
      h.current.onText(text.current)
    }
    r.onerror = (e) => {
      if (e.error !== 'aborted') h.current.onError(e.error)
    }
    r.onend = () => {
      rec.current = null
      setListening(false)
      h.current.onEnd(text.current, userStopped.current)
    }
    try {
      r.start()
    } catch {
      h.current.onError('start_failed')
      return false
    }
    rec.current = r
    setListening(true)
    return true
  }, [])

  const stop = useCallback(() => {
    if (!rec.current) return
    userStopped.current = true
    try { rec.current.stop() } catch { /* already stopped */ }
  }, [])

  useEffect(() => () => { try { rec.current?.abort() } catch { /* noop */ } }, [])

  return { support, listening, start, stop }
}
