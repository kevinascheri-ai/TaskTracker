// Core types for Up Next, the voice-first task tracker

export type TaskStatus = 'todo' | 'done'
export type Priority = 'p0' | 'p1' | 'p2' | 'p3'

export const PRIORITIES: Priority[] = ['p0', 'p1', 'p2', 'p3']

export const PRIORITY_LABEL: Record<Priority, string> = {
  p0: 'Now',
  p1: 'Soon',
  p2: 'Later',
  p3: 'Someday',
}

export interface Task {
  id: string
  title: string
  status: TaskStatus
  priority: Priority
  score: number // 1-100 rank within a priority group, higher = do first
  note?: string
  due?: string // short human label: "today", "Fri", "Dec 3"
  link?: string
  order: number // legacy manual order, kept for old rows
  createdAt: string // ISO datetime
  completedAt?: string // ISO datetime when marked done
  dayCreated: string // YYYY-MM-DD
}

export interface Settings {
  timezone: string
  dayRolloverHour: number // hour (0-23) when a new day starts
}

export const DEFAULT_SETTINGS: Settings = {
  timezone: 'America/Los_Angeles',
  dayRolloverHour: 17,
}

export const TIMEZONES = [
  { value: 'Pacific/Honolulu', label: 'Hawaii' },
  { value: 'America/Anchorage', label: 'Alaska' },
  { value: 'America/Los_Angeles', label: 'Pacific' },
  { value: 'America/Denver', label: 'Mountain' },
  { value: 'America/Chicago', label: 'Central' },
  { value: 'America/New_York', label: 'Eastern' },
  { value: 'Europe/London', label: 'London' },
  { value: 'Europe/Paris', label: 'Paris' },
  { value: 'Asia/Tokyo', label: 'Tokyo' },
  { value: 'Australia/Sydney', label: 'Sydney' },
]

export const ROLLOVER_HOURS = [
  { value: 0, label: 'Midnight' },
  { value: 3, label: '3 AM' },
  { value: 5, label: '5 AM' },
  { value: 6, label: '6 AM' },
  { value: 17, label: '5 PM' },
  { value: 18, label: '6 PM' },
  { value: 21, label: '9 PM' },
]

// The "day" a moment belongs to, given a timezone and the hour a new day starts.
export function dayOf(date: Date, timezone?: string, rolloverHour?: number): string {
  const tz = timezone || DEFAULT_SETTINGS.timezone
  const rollover = rolloverHour ?? DEFAULT_SETTINGS.dayRolloverHour
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date)
  const get = (type: string) => parseInt(parts.find((p) => p.type === type)?.value || '0', 10)
  const y = get('year'), m = get('month'), d = get('day'), h = get('hour')
  const shifted = new Date(Date.UTC(y, m - 1, h < rollover ? d - 1 : d))
  return shifted.toISOString().slice(0, 10)
}

export function getToday(timezone?: string, rolloverHour?: number): string {
  return dayOf(new Date(), timezone, rolloverHour)
}

export function getLinkLabel(url: string): string {
  try {
    const host = new URL(url).hostname.replace('www.', '')
    return host.split('.')[0]
  } catch {
    return 'Link'
  }
}
