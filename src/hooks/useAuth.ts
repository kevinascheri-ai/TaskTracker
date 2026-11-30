'use client'

import { useCallback, useEffect, useState } from 'react'
import type { User, SupabaseClient, Session, AuthChangeEvent } from '@supabase/supabase-js'
import { getSupabase } from '@/lib/supabase'

export function useAuth() {
  const [user, setUser] = useState<User | null>(null)
  const [loading, setLoading] = useState(true)
  const [configError, setConfigError] = useState(false)

  useEffect(() => {
    let supabase: SupabaseClient
    try {
      supabase = getSupabase()
    } catch {
      setConfigError(true)
      setLoading(false)
      return
    }
    supabase.auth.getSession().then(({ data }: { data: { session: Session | null } }) => {
      setUser(data.session?.user ?? null)
      setLoading(false)
    }).catch(() => setLoading(false))
    const { data } = supabase.auth.onAuthStateChange((_event: AuthChangeEvent, session: Session | null) => {
      setUser(session?.user ?? null)
      setLoading(false)
    })
    return () => data.subscription.unsubscribe()
  }, [])

  const signOut = useCallback(async () => {
    await getSupabase().auth.signOut()
    setUser(null)
  }, [])

  return { user, loading, configError, signOut }
}
