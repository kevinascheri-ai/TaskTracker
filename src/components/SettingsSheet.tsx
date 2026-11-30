'use client'

import { useState } from 'react'
import { Settings, TIMEZONES, ROLLOVER_HOURS } from '@/types'

interface Props {
  email: string
  settings: Settings
  onClose: () => void
  onSave: (s: Settings) => void
  onSignOut: () => void
}

export function SettingsSheet({ email, settings, onClose, onSave, onSignOut }: Props) {
  const [s, setS] = useState(settings)
  const update = (patch: Partial<Settings>) => {
    const next = { ...s, ...patch }
    setS(next)
    onSave(next)
  }
  return (
    <div className="sheet-wrap" onClick={onClose}>
      <div className="sheet glass" role="dialog" aria-label="Settings" onClick={(e) => e.stopPropagation()}>
        <div className="sheet-hd">
          <h2>Settings</h2>
          <button className="pill" type="button" onClick={onClose}>Done</button>
        </div>
        <label className="field">
          <span>Time zone</span>
          <select id="tz" value={s.timezone} onChange={(e) => update({ timezone: e.target.value })}>
            {TIMEZONES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
          </select>
        </label>
        <label className="field">
          <span>New day starts at</span>
          <select id="rollover" value={s.dayRolloverHour} onChange={(e) => update({ dayRolloverHour: Number(e.target.value) })}>
            {ROLLOVER_HOURS.map((h) => <option key={h.value} value={h.value}>{h.label}</option>)}
          </select>
        </label>
        <p className="hint">This decides what counts as &quot;done today&quot; on the ring.</p>
        <div className="account">
          <span>Signed in as {email}</span>
          <button className="pill" type="button" onClick={onSignOut}>Sign out</button>
        </div>
      </div>
    </div>
  )
}
