import { createClient } from '@supabase/supabase-js'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const PRIS = ['p0', 'p1', 'p2', 'p3']
const PRIORITY_RULES = `Priorities:
- "p0" Now: urgent, due within about two days, or blocking other things
- "p1" Soon: this week, or important
- "p2" Later: real but no time pressure
- "p3" Someday: ideas and maybe-dos`

type InTask = { id: string; title: string; priority: string; score?: number; note?: string; due?: string; created?: string }

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

const str = (v: unknown, max: number) => String(v ?? '').replace(/\s+/g, ' ').trim().slice(0, max)

function cleanTasks(raw: unknown): InTask[] {
  if (!Array.isArray(raw)) return []
  return raw.slice(0, 200).map((t) => ({
    id: str(t?.id, 64),
    title: str(t?.title, 160),
    priority: PRIS.includes(t?.priority) ? t.priority : 'p1',
    score: Number.isFinite(+t?.score) ? Math.round(+t.score) : 50,
    note: str(t?.note, 160),
    due: str(t?.due, 24),
    created: str(t?.created, 24),
  })).filter((t) => t.id && t.title)
}

function dumpPrompt(text: string, tasks: InTask[], today: string) {
  const rows = tasks.map((t) => `${t.id} | ${t.priority} | ${t.score} | ${t.title} | ${t.due || '-'}`).join('\n') || '(none)'
  return `Today is ${today}.

Current open tasks (id | priority | score | title | due):
${rows}

Brain dump (speech-to-text; it may ramble, repeat itself, or contain transcription errors):
"""${text}"""

Rules:
- Split the brain dump into separate concrete actions, one task each. Merge repeats. Drop filler and thinking out loud.
- title: short imperative starting with a verb, at most 8 words, keeping names and specifics. Extra detail goes in note (at most 15 words), else "".
- Never re-add something already in the current list. If the speaker adds detail, a deadline or urgency to an existing task, put it in update with that id.
- If the speaker says an existing task is done, handled or cancelled, put its id in done.
- score: 1-100 for urgency and importance together, on the same scale as the current scores, so new tasks rank correctly among them.
- due: a short label only if a time was said or clearly implied ("today", "Fri", "Dec 3"), else "".

${PRIORITY_RULES}

Reply with JSON only, no prose, in exactly this shape:
{"add":[{"title":"","note":"","priority":"p1","score":50,"due":""}],"update":[{"id":"","note":"","due":"","priority":"","score":0}],"done":[]}`
}

function rerankPrompt(tasks: InTask[], today: string) {
  const rows = tasks.map((t) => `${t.id} | ${t.priority} | ${t.title} | ${t.note || '-'} | ${t.due || '-'} | added ${t.created || '-'}`).join('\n')
  return `Today is ${today}. Re-rank this to-do list by urgency and importance.

Tasks (id | current priority | title | note | due | added):
${rows}

${PRIORITY_RULES}
score: 1-100, higher means do it first.

Reply with JSON only, including every id exactly once:
{"ranked":[{"id":"","priority":"p0","score":90}]}`
}

function parseJSON(text: string) {
  const m = text.match(/\{[\s\S]*\}/)
  if (!m) throw new Error('no json')
  return JSON.parse(m[0])
}

// Your own Claude API key if set; otherwise Vercel AI Gateway, which deployed
// functions reach with the project's automatic OIDC token (no key to manage).
function pickProvider(req: Request) {
  const key = process.env.ANTHROPIC_API_KEY
  if (key) {
    return { kind: 'anthropic', url: 'https://api.anthropic.com/v1/messages', headers: { 'x-api-key': key } as Record<string, string>, model: process.env.ANTHROPIC_MODEL || 'claude-haiku-5-5' }
  }
  const token = process.env.AI_GATEWAY_API_KEY || req.headers.get('x-vercel-oidc-token') || process.env.VERCEL_OIDC_TOKEN
  if (token) {
    return { kind: 'gateway', url: 'https://ai-gateway.vercel.sh/v1/messages', headers: { authorization: `Bearer ${token}` } as Record<string, string>, model: process.env.GATEWAY_MODEL || 'anthropic/claude-haiku-5.5' }
  }
  return null
}

// Health check: which provider is wired up, and whether AI Gateway accepts the token.
// Reports no balances or user data.
export async function GET(req: Request) {
  const provider = pickProvider(req)
  let gateway: string | undefined
  if (provider?.kind === 'gateway') {
    try {
      const r = await fetch('https://ai-gateway.vercel.sh/v1/credits', { headers: provider.headers })
      if (r.ok) {
        const c = await r.json().catch(() => ({}))
        const left = Number(c?.balance || 0) + Number(c?.token_pass?.remaining || 0)
        gateway = left > 0 ? 'ok' : 'no_credits'
      } else gateway = `rejected_${r.status}`
    } catch { gateway = 'unreachable' }
  }
  return json({ ready: !!provider, provider: provider?.kind || null, model: provider?.model || null, gateway })
}

export async function POST(req: Request) {
  const provider = pickProvider(req)
  if (!provider) {
    return json({ error: 'missing_key', message: 'Add ANTHROPIC_API_KEY in Vercel, then redeploy.' }, 503)
  }

  // Only signed-in users (and, if set, only the allowed emails) can spend the API key
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return json({ error: 'signed_out', message: 'Sign in first.' }, 401)
  const supabase = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false },
  })
  const { data: userData, error: userError } = await supabase.auth.getUser(token)
  const user = userData?.user
  if (userError || !user) return json({ error: 'signed_out', message: 'Sign in again.' }, 401)
  const allowed = (process.env.ALLOWED_EMAILS || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
  if (allowed.length && !allowed.includes((user.email || '').toLowerCase())) {
    return json({ error: 'not_allowed', message: 'This account isn\'t allowed to use sorting.' }, 403)
  }

  let body: Record<string, unknown>
  try { body = await req.json() } catch { return json({ error: 'bad_request' }, 400) }
  const mode = body.mode === 'rerank' ? 'rerank' : 'dump'
  const tasks = cleanTasks(body.tasks)
  const today = str(body.today, 60) || new Date().toDateString()
  const text = str(body.text, 6000)
  if (mode === 'dump' && !text) return json({ error: 'empty', message: 'Nothing to sort.' }, 400)
  if (mode === 'rerank' && tasks.length < 2) return json({ ranked: [] })

  const prompt = mode === 'dump' ? dumpPrompt(text, tasks, today) : rerankPrompt(tasks, today)
  const res = await fetch(provider.url, {
    method: 'POST',
    headers: { ...provider.headers, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model: provider.model,
      max_tokens: 2500,
      system: 'You organize a busy person\'s spoken to-do lists. You reply with valid JSON only.',
      messages: [{ role: 'user', content: prompt }],
    }),
  })

  if (!res.ok) {
    const err = await res.json().catch(() => ({}))
    const type = err?.error?.type || ''
    const code = res.status === 401 || res.status === 403 ? 'bad_key'
      : res.status === 402 || /credit|insufficient|billing/i.test(type) ? 'no_credits'
      : res.status === 429 || type === 'rate_limit_error' ? 'rate_limited'
      : res.status === 529 ? 'overloaded' : 'claude_error'
    console.error('Claude API error', provider.kind, res.status, type, err?.error?.message)
    return json({ error: code, message: err?.error?.message || 'Claude request failed.' }, 502)
  }

  const data = await res.json()
  const textOut = (data?.content || []).filter((c: { type: string }) => c.type === 'text').map((c: { text: string }) => c.text).join('')
  let out: Record<string, unknown>
  try { out = parseJSON(textOut) } catch {
    return json({ error: 'bad_reply', message: 'Claude replied in an unexpected format.' }, 502)
  }

  const ids = new Set(tasks.map((t) => t.id))
  if (mode === 'rerank') {
    const ranked = (Array.isArray(out.ranked) ? out.ranked : [])
      .filter((r) => ids.has(String(r?.id)))
      .map((r) => ({ id: String(r.id), priority: PRIS.includes(r.priority) ? r.priority : undefined, score: Number.isFinite(+r.score) ? +r.score : undefined }))
    return json({ ranked })
  }

  const add = (Array.isArray(out.add) ? out.add : []).slice(0, 30)
    .map((a) => ({ title: str(a?.title, 140), note: str(a?.note, 200), priority: PRIS.includes(a?.priority) ? a.priority : 'p1', score: Number.isFinite(+a?.score) ? Math.max(1, Math.min(100, +a.score)) : 50, due: str(a?.due, 24) }))
    .filter((a) => a.title)
  const update = (Array.isArray(out.update) ? out.update : [])
    .filter((u) => ids.has(String(u?.id)))
    .map((u) => ({ id: String(u.id), note: str(u?.note, 200), due: str(u?.due, 24), priority: PRIS.includes(u?.priority) ? u.priority : undefined, score: Number.isFinite(+u?.score) && +u.score > 0 ? +u.score : undefined }))
  const done = (Array.isArray(out.done) ? out.done : []).map(String).filter((id: string) => ids.has(id))
  return json({ add, update, done })
}
