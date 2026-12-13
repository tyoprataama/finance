import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/context/AuthContext'
import {
  DEMO_PERSONAL_WS_ID,
  demoSetOpening,
  getDemoOpenings,
  subscribeDemo,
} from '@/lib/demo'

/**
 * Editable per-month opening balances ("sisa bulan lalu"), scoped per workspace
 * and keyed by 'YYYY-MM'.
 */
export function useOpeningBalances(workspaceId: string | undefined) {
  const { user, demo } = useAuth()
  const wsId = workspaceId ?? (demo ? DEMO_PERSONAL_WS_ID : undefined)
  const [overrides, setOverrides] = useState<Record<string, number>>({})
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const loadedWsRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!wsId) {
      setOverrides({})
      setLoading(false)
      return
    }
    if (demo) {
      setOverrides(getDemoOpenings(wsId))
      setError(null)
      loadedWsRef.current = wsId
      setLoading(false)
      return
    }
    if (!user) {
      setLoading(false)
      return
    }
    setError(null)
    if (loadedWsRef.current !== wsId) setLoading(true)

    const { data, error: err } = await supabase
      .from('finance_monthly_balances')
      .select('month, opening_balance')
      .eq('workspace_id', wsId)
    if (err) {
      setError(err.message)
    } else if (data) {
      const map: Record<string, number> = {}
      for (const row of data as Array<{
        month: string
        opening_balance: number
      }>) {
        map[row.month] = Number(row.opening_balance)
      }
      setOverrides(map)
      loadedWsRef.current = wsId
    }
    setLoading(false)
  }, [user, demo, wsId])

  useEffect(() => {
    void load()
    if (demo && wsId) {
      return subscribeDemo(() => setOverrides(getDemoOpenings(wsId)))
    }
  }, [load, demo, wsId])

  const setOverride = useCallback(
    async (month: string, amount: number | null): Promise<string | null> => {
      if (!wsId) return 'Buku belum dipilih.'
      if (demo) {
        demoSetOpening(month, amount, wsId)
        return null
      }
      if (!user) return 'Sesi tidak aktif.'
      if (amount == null) {
        const { error: err } = await supabase
          .from('finance_monthly_balances')
          .delete()
          .eq('workspace_id', wsId)
          .eq('month', month)
        if (err) return err.message
      } else {
        const { error: err } = await supabase
          .from('finance_monthly_balances')
          .upsert(
            {
              user_id: user.id,
              workspace_id: wsId,
              month,
              opening_balance: amount,
            },
            { onConflict: 'workspace_id,month' },
          )
        if (err) return err.message
      }
      await load()
      return null
    },
    [user, demo, wsId, load],
  )

  return { overrides, loading, error, reload: load, setOverride }
}
