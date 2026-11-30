'use client'

import { useAuth } from '@/hooks/useAuth'
import { AuthScreen } from '@/components/AuthScreen'
import { TaskPad } from '@/components/TaskPad'

export default function Home() {
  const { user, loading, configError, signOut } = useAuth()

  if (configError) {
    return <div className="splash"><div className="glass splash-card">Supabase settings are missing on this deployment.</div></div>
  }
  if (loading) {
    return <div className="splash"><div className="glass splash-card">Loading…</div></div>
  }
  if (!user) return <AuthScreen />
  return <TaskPad key={user.id} user={user} onSignOut={signOut} />
}
