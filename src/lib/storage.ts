import { Task, Settings, DEFAULT_SETTINGS, PRIORITIES, Priority } from '@/types'
import { getSupabase } from './supabase'

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>

function rowToTask(row: Row): Task {
  return {
    id: row.id,
    title: row.title,
    status: row.status === 'done' ? 'done' : 'todo',
    priority: PRIORITIES.includes(row.priority) ? (row.priority as Priority) : 'p1',
    score: typeof row.score === 'number' ? row.score : 50,
    note: row.note || undefined,
    due: row.due_label || undefined,
    link: row.link || undefined,
    order: row.order_index ?? 0,
    createdAt: row.created_at,
    completedAt: row.completed_at || undefined,
    dayCreated: row.day_created,
  }
}

function taskToRow(userId: string, t: Task): Row {
  return {
    id: t.id,
    user_id: userId,
    title: t.title,
    status: t.status,
    priority: t.priority,
    score: t.score,
    note: t.note || null,
    due_label: t.due || null,
    link: t.link || null,
    order_index: Math.round(t.order || 0),
    day_created: t.dayCreated,
    created_at: t.createdAt,
    completed_at: t.completedAt || null,
  }
}

const same = (a: Task, b: Task) => JSON.stringify(a) === JSON.stringify(b)

export const tasksApi = {
  // Open tasks plus anything finished in the last 30 days
  async getAll(userId: string): Promise<Task[]> {
    const since = new Date(Date.now() - 30 * 864e5).toISOString()
    const { data, error } = await getSupabase()
      .from('tasks')
      .select('*')
      .eq('user_id', userId)
      .or(`status.eq.todo,completed_at.gte.${since}`)
      .limit(1000)
    if (error) throw error
    return (data || []).map(rowToTask)
  },

  // Write only what changed between two versions of the list
  async persistDiff(userId: string, prev: Task[], next: Task[]): Promise<void> {
    const before = new Map(prev.map((t) => [t.id, t]))
    const after = new Set(next.map((t) => t.id))
    const upserts = next.filter((t) => {
      const old = before.get(t.id)
      return !old || !same(old, t)
    })
    const deletes = prev.filter((t) => !after.has(t.id)).map((t) => t.id)
    const supabase = getSupabase()
    if (upserts.length) {
      const { error } = await supabase.from('tasks').upsert(upserts.map((t) => taskToRow(userId, t)))
      if (error) throw error
    }
    if (deletes.length) {
      const { error } = await supabase.from('tasks').delete().in('id', deletes)
      if (error) throw error
    }
  },
}

export const settingsApi = {
  async get(userId: string): Promise<Settings> {
    const supabase = getSupabase()
    const { data } = await supabase.from('settings').select('*').eq('user_id', userId).maybeSingle()
    if (data) {
      return {
        timezone: data.timezone ?? DEFAULT_SETTINGS.timezone,
        dayRolloverHour: data.day_rollover_hour ?? DEFAULT_SETTINGS.dayRolloverHour,
      }
    }
    await supabase.from('settings').insert({
      user_id: userId,
      timezone: DEFAULT_SETTINGS.timezone,
      day_rollover_hour: DEFAULT_SETTINGS.dayRolloverHour,
    })
    return { ...DEFAULT_SETTINGS }
  },

  async update(userId: string, s: Settings): Promise<void> {
    const { error } = await getSupabase()
      .from('settings')
      .upsert({ user_id: userId, timezone: s.timezone, day_rollover_hour: s.dayRolloverHour })
    if (error) throw error
  },
}
