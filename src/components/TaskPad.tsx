'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { User } from '@supabase/supabase-js'
import { Task, Settings, Priority, PRIORITIES, PRIORITY_LABEL, DEFAULT_SETTINGS, dayOf, getToday, getLinkLabel } from '@/types'
import { tasksApi, settingsApi } from '@/lib/storage'
import { getSupabase } from '@/lib/supabase'
import { useSpeech } from '@/hooks/useSpeech'
import { SettingsSheet } from './SettingsSheet'
import { MicIcon, KeyboardIcon, SortIcon, CheckIcon, GearIcon, ChevronIcon } from './icons'

const RING = 163.4
const rank = (a: Task, b: Task) =>
  PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) || b.score - a.score || a.createdAt.localeCompare(b.createdAt)
const sortOpen = (list: Task[]) => list.filter((t) => t.status === 'todo').sort(rank)
const reduced = () => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
const longDate = () => new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' })
const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`)

type Say = { text: string; undo: boolean; rec: boolean }
type AddItem = { title: string; note?: string; priority?: Priority; score?: number; due?: string }
type SortReply = { add?: AddItem[]; update?: { id: string; note?: string; due?: string; priority?: Priority; score?: number }[]; done?: string[] }
type RankReply = { ranked?: { id: string; priority?: Priority; score?: number }[] }
type ApiError = Error & { code?: string }

async function callSort<T>(payload: Record<string, unknown>): Promise<T> {
  const { data } = await getSupabase().auth.getSession()
  const res = await fetch('/api/sort', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${data.session?.access_token || ''}` },
    body: JSON.stringify(payload),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok) {
    const err: ApiError = new Error(body.message || 'Sorting failed')
    err.code = body.error || String(res.status)
    throw err
  }
  return body as T
}

// Used when Claude isn't reachable: one task per sentence
function naiveSplit(text: string): AddItem[] {
  return text
    .split(/(?:[.!?;\n]+|,?\s+(?:and then|also|then)\s+)/i)
    .map((s) => s.trim().replace(/^(and|so|um|uh|okay|ok)\b[\s,]*/i, ''))
    .filter((s) => s.length > 2)
    .slice(0, 20)
    .map((s) => ({ title: s.charAt(0).toUpperCase() + s.slice(1), priority: 'p1' as Priority, score: 50 }))
}

function errorNote(code?: string) {
  switch (code) {
    case 'missing_key': return 'add your Claude API key for smart sorting'
    case 'bad_key': return 'Claude access was rejected'
    case 'no_credits': return 'Vercel AI Gateway is out of credits'
    case 'rate_limited':
    case 'overloaded': return 'Claude is busy'
    case 'signed_out': return 'sign in again for smart sorting'
    case 'not_allowed': return 'this account can\'t use sorting'
    default: return 'Claude unavailable'
  }
}

export function TaskPad({ user, onSignOut }: { user: User; onSignOut: () => void }) {
  const [tasks, setTasks] = useState<Task[]>([])
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS)
  const [loaded, setLoaded] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [open, setOpen] = useState<string | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const [leaving, setLeaving] = useState<Record<string, 'r' | 'l'>>({})
  const [fresh, setFresh] = useState<string[]>([])
  const [say, setSay] = useState<Say>({ text: '', undo: false, rec: false })
  const [busy, setBusy] = useState(false)
  const [live, setLive] = useState('')
  const [compose, setCompose] = useState(false)
  const [dump, setDump] = useState('')
  const [showSettings, setShowSettings] = useState(false)

  const tasksRef = useRef<Task[]>([])
  const undoRef = useRef<Task[] | null>(null)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const pending = useRef(0)
  const sayTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const dumpRef = useRef<HTMLTextAreaElement>(null)
  const suppressClick = useRef(false)
  const speechError = useRef<string | null>(null)
  const drag = useRef<{ card: HTMLElement; row: HTMLElement; id: string; x: number; y: number; dx: number; on: boolean; pid: number } | null>(null)

  /* ---------- status pill (doubles as the undo toast) ---------- */
  const speech = useSpeech({
    onText: (t) => setLive(t),
    onEnd: (t) => {
      const text = t.trim()
      if (text) { void sortDump(text); return }
      setLive('')
      if (!speechError.current) showSay('Didn\'t catch that. Tap and try again.', { hold: 4000 })
      speechError.current = null
    },
    onError: (code) => {
      speechError.current = code
      setLive('')
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        showSay('Mic or dictation is off for Safari, so typing it is', { hold: 6000 })
        openCompose()
      } else if (code === 'no-speech') showSay('Didn\'t hear anything. Tap and try again.', { hold: 4000 })
      else if (code === 'audio-capture') showSay('No microphone found', { hold: 4000 })
      else if (code === 'network') showSay('Speech service unreachable. Try again or type.', { hold: 5000 })
      else showSay('The mic stopped. Tap to try again.', { hold: 4000 })
    },
  })
  const idleText = speech.support === 'yes' ? 'Tap the mic and talk' : 'Tap the mic to add tasks'
  const idleRef = useRef(idleText)
  idleRef.current = idleText

  const showSay = useCallback((text: string, opts: { undo?: boolean; hold?: number; rec?: boolean } = {}) => {
    setSay({ text, undo: !!opts.undo, rec: !!opts.rec })
    clearTimeout(sayTimer.current)
    if (opts.hold) sayTimer.current = setTimeout(() => setSay({ text: '', undo: false, rec: false }), opts.hold)
  }, [])
  const toast = (msg: string, undo = true) => showSay(msg, { undo: undo && !!undoRef.current, hold: 5000 })

  /* ---------- data ---------- */
  const load = useCallback(async () => {
    try {
      const [t, s] = await Promise.all([tasksApi.getAll(user.id), settingsApi.get(user.id)])
      if (pending.current) return
      tasksRef.current = t
      setTasks(t)
      setSettings(s)
      setLoadError(false)
    } catch (e) {
      console.error(e)
      setLoadError(true)
    } finally {
      setLoaded(true)
    }
  }, [user.id])

  useEffect(() => { void load() }, [load])
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible' && !pending.current && !drag.current) void load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  const commit = useCallback((next: Task[]) => {
    const prev = tasksRef.current
    tasksRef.current = next
    setTasks(next)
    pending.current++
    queue.current = queue.current
      .then(() => tasksApi.persistDiff(user.id, prev, next))
      .catch((err) => {
        console.error('Save failed', err)
        showSay('Couldn\'t save that. Reloading your list.', { hold: 5000 })
        pending.current = 1
        setTimeout(() => { pending.current = 0; void load() }, 300)
      })
      .finally(() => { pending.current = Math.max(0, pending.current - 1) })
  }, [user.id, load, showSay])

  const snap = () => { undoRef.current = tasksRef.current }
  const undo = () => {
    if (!undoRef.current) return
    commit(undoRef.current)
    undoRef.current = null
    showSay('Undone', { hold: 2000 })
  }

  const openList = useMemo(() => sortOpen(tasks), [tasks])
  const doneList = useMemo(
    () => tasks.filter((t) => t.status === 'done').sort((a, b) => (b.completedAt || '').localeCompare(a.completedAt || '')),
    [tasks],
  )
  const today = getToday(settings.timezone, settings.dayRolloverHour)
  const nToday = doneList.filter((t) => t.completedAt && dayOf(new Date(t.completedAt), settings.timezone, settings.dayRolloverHour) === today).length
  const total = openList.length + nToday

  /* ---------- task actions ---------- */
  const finishTask = (t: Task, kind: 'done' | 'del') => {
    if (leaving[t.id]) return
    snap()
    setLeaving((l) => ({ ...l, [t.id]: kind === 'del' ? 'l' : 'r' }))
    try { navigator.vibrate?.(10) } catch { /* not supported */ }
    const run = () => {
      const cur = tasksRef.current
      const next = kind === 'del'
        ? cur.filter((x) => x.id !== t.id)
        : cur.map((x) => (x.id === t.id ? { ...x, status: 'done' as const, completedAt: new Date().toISOString() } : x))
      commit(next)
      setLeaving((l) => { const n = { ...l }; delete n[t.id]; return n })
      setOpen((o) => (o === t.id ? null : o))
      toast((kind === 'del' ? 'Deleted: ' : 'Done: ') + t.title)
    }
    if (reduced()) run(); else setTimeout(run, 240)
  }

  const move = (t: Task, dir: -1 | 1) => {
    const l = sortOpen(tasksRef.current)
    const i = l.findIndex((x) => x.id === t.id), j = i + dir
    if (i < 0 || j < 0 || j >= l.length) return
    snap()
    const nb = l[j], k = l[j + dir]
    const edge = k && k.priority === nb.priority ? k.score : nb.score - dir * 2
    const gap = edge - nb.score
    const score = nb.score + (Math.abs(gap) > 1e-6 ? gap / 2 : -dir * 0.01)
    commit(tasksRef.current.map((x) => (x.id === t.id ? { ...x, priority: nb.priority, score } : x)))
  }

  const setPriority = (t: Task, p: Priority) => {
    if (t.priority === p) return
    snap()
    commit(tasksRef.current.map((x) => (x.id === t.id ? { ...x, priority: p } : x)))
  }

  const saveEdit = (id: string, value: string) => {
    setEditing(null)
    const v = value.trim()
    const t = tasksRef.current.find((x) => x.id === id)
    if (!t || !v || v === t.title) return
    snap()
    commit(tasksRef.current.map((x) => (x.id === id ? { ...x, title: v.slice(0, 140) } : x)))
  }

  const restore = (t: Task) => {
    snap()
    commit(tasksRef.current.map((x) => (x.id === t.id ? { ...x, status: 'todo' as const, completedAt: undefined } : x)))
    toast('Restored: ' + t.title)
  }

  const clearDone = () => {
    const n = tasksRef.current.filter((t) => t.status === 'done').length
    if (!n) return
    snap()
    commit(tasksRef.current.filter((t) => t.status !== 'done'))
    toast(`Cleared ${n} done`)
  }

  /* ---------- Claude ---------- */
  async function sortDump(text: string) {
    setBusy(true)
    setLive(text)
    showSay('Sorting your list…')
    snap()
    const current = sortOpen(tasksRef.current)
    let reply: SortReply
    let note = ''
    try {
      reply = await callSort<SortReply>({
        mode: 'dump',
        text,
        today: longDate(),
        tasks: current.map((t) => ({ id: t.id, title: t.title, priority: t.priority, score: Math.round(t.score), due: t.due })),
      })
    } catch (e) {
      note = `${errorNote((e as ApiError).code)}, so it was split by sentence`
      reply = { add: naiveSplit(text) }
    }
    const now = new Date().toISOString()
    const day = getToday(settings.timezone, settings.dayRolloverHour)
    let next = [...tasksRef.current]
    const ids: string[] = []
    for (const a of reply.add || []) {
      if (!a.title) continue
      const id = newId()
      ids.push(id)
      next.push({
        id, title: a.title, note: a.note || undefined, due: a.due || undefined,
        priority: PRIORITIES.includes(a.priority as Priority) ? (a.priority as Priority) : 'p1',
        score: Number.isFinite(a.score) ? Number(a.score) : 50,
        status: 'todo', order: 0, createdAt: now, dayCreated: day,
      })
    }
    for (const u of reply.update || []) {
      next = next.map((x) => (x.id === u.id && x.status === 'todo'
        ? { ...x, note: u.note || x.note, due: u.due || x.due, priority: u.priority || x.priority, score: u.score ?? x.score }
        : x))
    }
    let nDone = 0
    for (const id of reply.done || []) {
      next = next.map((x) => (x.id === id && x.status === 'todo' ? (nDone++, { ...x, status: 'done' as const, completedAt: now }) : x))
    }
    commit(next)
    setBusy(false)
    setLive('')
    setFresh(ids)
    setTimeout(() => setFresh([]), 6000)
    const msg = ids.length ? `Added ${ids.length} task${ids.length > 1 ? 's' : ''}${nDone ? `, ${nDone} done` : ''}` : nDone ? `Marked ${nDone} done` : 'No new tasks found'
    showSay(note ? `${msg} · ${note}` : msg, { undo: true, hold: note ? 8000 : 5000 })
    if (ids[0]) {
      requestAnimationFrame(() => document.querySelector(`[data-id="${ids[0]}"]`)?.scrollIntoView({ block: 'center', behavior: reduced() ? 'auto' : 'smooth' }))
    }
  }

  async function rerank() {
    const l = sortOpen(tasksRef.current)
    if (busy || speech.listening || l.length < 2) return
    setBusy(true)
    showSay('Re-ranking your list…')
    try {
      const reply = await callSort<RankReply>({
        mode: 'rerank',
        today: longDate(),
        tasks: l.map((t) => ({ id: t.id, title: t.title, priority: t.priority, note: t.note, due: t.due, created: t.createdAt.slice(0, 10) })),
      })
      const map = new Map((reply.ranked || []).map((r) => [r.id, r]))
      if (!map.size) throw new Error('empty')
      snap()
      commit(tasksRef.current.map((x) => {
        const r = map.get(x.id)
        return r ? { ...x, priority: r.priority || x.priority, score: r.score ?? x.score } : x
      }))
      showSay(`Re-ranked ${map.size} tasks`, { undo: true, hold: 5000 })
    } catch (e) {
      showSay(`Couldn't re-rank · ${errorNote((e as ApiError).code)}`, { hold: 6000 })
    }
    setBusy(false)
  }

  /* ---------- mic + typing ---------- */
  function openCompose() {
    setCompose(true)
    dumpRef.current?.focus()
    window.scrollTo({ top: 0, behavior: 'auto' })
  }
  const closeCompose = () => { setCompose(false); dumpRef.current?.blur() }

  function micClick() {
    if (busy) return
    if (speech.listening) { speech.stop(); return }
    if (speech.support !== 'yes') { openCompose(); return }
    speechError.current = null
    setLive('')
    if (speech.start()) showSay('Listening · tap to finish', { rec: true })
    else openCompose()
  }

  const submitDump = () => {
    const v = dump.trim()
    if (!v || busy) return
    setDump('')
    closeCompose()
    void sortDump(v)
  }

  // Desktop shortcuts: Space talks, N types, Esc closes
  const micRef = useRef(micClick)
  micRef.current = micClick
  const composeRef = useRef(openCompose)
  composeRef.current = openCompose
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '')
      if (/INPUT|TEXTAREA|SELECT/.test(tag)) { if (e.key === 'Escape') (document.activeElement as HTMLElement).blur(); return }
      if (e.key === ' ' && !e.repeat && tag !== 'BUTTON' && tag !== 'SUMMARY') { e.preventDefault(); micRef.current() }
      else if (e.key === 'n' || e.key === 'N') { e.preventDefault(); composeRef.current() }
      else if (e.key === 'Escape') { setOpen(null); setCompose(false) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  /* ---------- swipe right = done, left = delete ---------- */
  const finishRef = useRef(finishTask)
  finishRef.current = finishTask
  useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const d = drag.current
      if (!d || e.pointerId !== d.pid) return
      const dx = e.clientX - d.x, dy = e.clientY - d.y
      if (!d.on) {
        if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy) * 1.3) { d.on = true; d.row.classList.add('drag') }
        else if (Math.abs(dy) > 10) { drag.current = null; return }
        else return
      }
      d.dx = dx
      d.row.dataset.dir = dx > 0 ? 'r' : 'l'
      d.card.style.transform = `translateX(${dx}px)`
    }
    const onUp = () => {
      const d = drag.current
      drag.current = null
      if (!d || !d.on) return
      suppressClick.current = true
      setTimeout(() => { suppressClick.current = false }, 60)
      d.card.style.transform = ''
      const far = d.card.offsetWidth * 0.32
      const t = tasksRef.current.find((x) => x.id === d.id)
      if (t && Math.abs(d.dx) > far) finishRef.current(t, d.dx > 0 ? 'done' : 'del')
      else { d.row.classList.remove('drag'); delete d.row.dataset.dir }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    return () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
    }
  }, [])

  const onPointerDown = (e: React.PointerEvent) => {
    const target = e.target as HTMLElement
    const card = target.closest('.card') as HTMLElement | null
    if (!card || editing || target.closest('button,input,a') || (e.pointerType === 'mouse' && e.button !== 0)) return
    const row = card.parentElement as HTMLElement
    drag.current = { card, row, id: row.dataset.id || '', x: e.clientX, y: e.clientY, dx: 0, on: false, pid: e.pointerId }
  }

  /* ---------- render ---------- */
  if (!loaded) {
    return <div className="splash"><div className="glass splash-card">Loading your list…</div></div>
  }

  const statusText = say.text || (speech.listening ? 'Listening · tap to finish' : busy ? 'Working…' : idleText)

  return (
    <>
      <div className="scene" aria-hidden="true" />
      <div className="app">
        <header className="hd">
          <div>
            <h1>Up next</h1>
            <p className="meta">
              {openList.length ? `${openList.length} to go` : 'Nothing on deck'}{nToday ? ` · ${nToday} done today` : ''}
            </p>
          </div>
          <div className="hd-right">
            <button className="gear glass" type="button" aria-label="Settings" onClick={() => setShowSettings(true)}><GearIcon /></button>
            <div className="ring glass" aria-label={`${nToday} done today`}>
              <svg viewBox="0 0 64 64">
                <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#ff8a1f" /><stop offset="1" stopColor="#9b4dff" /></linearGradient></defs>
                <circle cx="32" cy="32" r="26" fill="none" stroke="var(--fill)" strokeWidth="6" />
                <circle className="arc" cx="32" cy="32" r="26" fill="none" stroke="url(#rg)" strokeWidth="6" strokeLinecap="round"
                  strokeDasharray={RING} strokeDashoffset={RING * (1 - (total ? nToday / total : 0))} transform="rotate(-90 32 32)" style={{ opacity: nToday ? 1 : 0 }} />
              </svg>
              <div><b>{nToday}</b><small>done</small></div>
            </div>
          </div>
        </header>

        {loadError && (
          <p className="empty glass"><b>Can&apos;t reach your list</b>Check your connection. <button className="pill" type="button" onClick={() => void load()}>Try again</button></p>
        )}

        <form className={`compose glass${compose ? ' show' : ''}`} onSubmit={(e) => { e.preventDefault(); submitDump() }} aria-hidden={!compose}>
          <label htmlFor="dump" className="sr">What&apos;s on your plate</label>
          <textarea
            id="dump" ref={dumpRef} value={dump} tabIndex={compose ? 0 : -1} enterKeyHint="go"
            placeholder="Pick up the dry cleaning, email the landlord about the leak before Friday, and at some point order more filament"
            onChange={(e) => setDump(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submitDump() } }}
          />
          <div className="cbar">
            <span className="tip">
              {speech.support === 'standalone'
                ? 'Home-screen apps can\'t use one-tap voice on iPhone. Open in Safari for that, or use your keyboard mic.'
                : speech.support === 'yes' ? 'Type it out, then hit Go.' : 'Tap the mic key on your keyboard and talk, then hit Go.'}
            </span>
            <button className="pill" type="button" tabIndex={compose ? 0 : -1} onClick={closeCompose}>Cancel</button>
            <button className="pill go" type="submit" tabIndex={compose ? 0 : -1}>Sort it</button>
          </div>
        </form>

        <ol onPointerDown={onPointerDown}>
          {openList.map((t, i) => {
            const groupStart = i === 0 || openList[i - 1].priority !== t.priority
            const count = groupStart ? openList.filter((x) => x.priority === t.priority).length : 0
            const dir = leaving[t.id]
            return [
              groupStart && (
                <li key={`sec-${t.priority}`} className="sec" data-p={t.priority}><b>{PRIORITY_LABEL[t.priority]}</b><span>{count}</span></li>
              ),
              <li key={t.id} data-id={t.id} data-p={t.priority} data-dir={dir}
                className={`row${fresh.includes(t.id) ? ' new' : ''}${dir ? ` drag ${dir === 'r' ? 'gone' : 'gone-l'}` : ''}`}>
                <div className="back" aria-hidden="true"><span className="bk-done">Done</span><span className="bk-del">Delete</span></div>
                <div className="card glass" onClick={() => { if (!suppressClick.current && editing !== t.id) setOpen(open === t.id ? null : t.id) }}>
                  <span className="rank">{i + 1}</span>
                  <div className="body">
                    {editing === t.id ? (
                      <input className="edit" defaultValue={t.title} autoFocus aria-label="Edit task"
                        onClick={(e) => e.stopPropagation()}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') { e.preventDefault(); saveEdit(t.id, e.currentTarget.value) }
                          if (e.key === 'Escape') setEditing(null)
                        }}
                        onBlur={(e) => saveEdit(t.id, e.currentTarget.value)} />
                    ) : <p className="t">{t.title}</p>}
                    {(t.due || t.note || t.link) && (
                      <p className="sub">
                        {t.due && <span className="due">{t.due}</span>}
                        {t.due && (t.note || t.link) && ' · '}
                        {t.note}
                        {t.link && <> {t.note && ' · '}<a href={t.link} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}>{getLinkLabel(t.link)} ↗</a></>}
                      </p>
                    )}
                  </div>
                  <button className="chk" type="button" aria-label={`Mark done: ${t.title}`} onClick={(e) => { e.stopPropagation(); finishTask(t, 'done') }}><CheckIcon /></button>
                  {open === t.id && (
                    <div className="acts" onClick={(e) => e.stopPropagation()}>
                      <button className="act" type="button" onClick={() => move(t, -1)}>Move up</button>
                      <button className="act" type="button" onClick={() => move(t, 1)}>Move down</button>
                      {PRIORITIES.map((p) => (
                        <button key={p} className={`act${t.priority === p ? ' sel' : ''}`} type="button" onClick={() => setPriority(t, p)}>{PRIORITY_LABEL[p]}</button>
                      ))}
                      <button className="act" type="button" onClick={() => setEditing(t.id)}>Edit</button>
                      <button className="act del" type="button" onClick={() => finishTask(t, 'del')}>Delete</button>
                    </div>
                  )}
                </div>
              </li>,
            ]
          })}
        </ol>

        {!openList.length && !loadError && (
          <p className="empty glass"><b>All clear</b>Tap the mic and talk through what&apos;s next.</p>
        )}

        {doneList.length > 0 && (
          <details className="done-box">
            <summary className="glass">Done {doneList.length}<ChevronIcon /></summary>
            <div className="dlist glass">
              <ul className="done">
                {doneList.slice(0, 60).map((t) => (
                  <li key={t.id}><span>{t.title}</span><button type="button" onClick={() => restore(t)}>Restore</button></li>
                ))}
              </ul>
              <button className="pill" type="button" onClick={clearDone}>Clear done</button>
            </div>
          </details>
        )}
      </div>

      <div className="dock">
        <div className={`say glass${say.rec || speech.listening ? ' rec' : ''}`} role="status">
          <p className="st">{statusText}</p>
          {say.undo && <button className="undo" type="button" onClick={undo}>Undo</button>}
          {live && <p className="live">{live}</p>}
        </div>
        <div className="bar glass">
          <button className="side" type="button" aria-label="Type instead" onClick={() => (compose ? closeCompose() : openCompose())}><KeyboardIcon /><span>Type</span></button>
          <button className={`mic${speech.listening ? ' on' : ''}${busy ? ' busy' : ''}`} type="button"
            aria-label={speech.listening ? 'Stop and sort' : 'Start talking'} onClick={micClick}><MicIcon /></button>
          <button className="side" type="button" aria-label="Re-rank with Claude" disabled={openList.length < 2 || busy} onClick={() => void rerank()}><SortIcon /><span>Rank</span></button>
        </div>
      </div>

      {showSettings && (
        <SettingsSheet
          email={user.email || ''}
          settings={settings}
          onClose={() => setShowSettings(false)}
          onSave={async (s) => {
            setSettings(s)
            try { await settingsApi.update(user.id, s) } catch { showSay('Couldn\'t save settings', { hold: 4000 }) }
          }}
          onSignOut={onSignOut}
        />
      )}
    </>
  )
}
