import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import type { Transaction, TransactionInput } from '@/types'
import { useAuth } from '@/context/AuthContext'
import {
  DEMO_PERSONAL_WS_ID,
  demoAddTransaction,
  demoUpdateTransaction,
  demoVoidTransaction,
  getDemoTransactions,
  subscribeDemo,
} from '@/lib/demo'

export function useTransactions(workspaceId: string | undefined) {
  const { user, demo } = useAuth()
  const wsId = workspaceId ?? (demo ? DEMO_PERSONAL_WS_ID : undefined)
  const [transactions, setTransactions] = useState<Transaction[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const loadedWsRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!wsId) {
      setTransactions([])
      setLoading(false)
      return
    }
    if (demo) {
      setTransactions(getDemoTransactions(wsId))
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

    const pageSize = 1000
    let from = 0
    const all: Transaction[] = []
    let fetchError: string | null = null
    for (;;) {
      const { data, error: err } = await supabase
        .from('finance_transactions')
        .select('*')
        .eq('workspace_id', wsId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false })
        .range(from, from + pageSize - 1)
      if (err) {
        fetchError = err.message
        break
      }
      const batch = (data ?? []) as Transaction[]
      all.push(...batch)
      if (batch.length < pageSize) break
      from += pageSize
    }
    if (fetchError) {
      setError(fetchError)
    } else {
      setTransactions(all)
      loadedWsRef.current = wsId
    }
    setLoading(false)
  }, [user, demo, wsId])

  useEffect(() => {
    void load()
    if (demo && wsId) {
      return subscribeDemo(() => setTransactions(getDemoTransactions(wsId)))
    }
  }, [load, demo, wsId])

  async function addTransactionWithId(
    input: TransactionInput,
  ): Promise<{ id: string | null; error: string | null }> {
    if (!wsId) return { id: null, error: 'Saku belum siap' }
    if (demo) {
      const id = demoAddTransaction(input, wsId)
      return { id, error: null }
    }
    if (!user) return { id: null, error: 'Belum login' }
    const { data, error: err } = await supabase
      .from('finance_transactions')
      .insert({
        user_id: user.id,
        workspace_id: wsId,
        type: input.type,
        amount: input.amount,
        category_id: input.category_id,
        note: input.note ?? null,
        date: input.date,
        counterparty: input.counterparty ?? null,
        payment_method: input.payment_method ?? null,
      })
      .select('id')
      .single()
    if (err) return { id: null, error: err.message }
    await load()
    return { id: (data as { id: string } | null)?.id ?? null, error: null }
  }

  async function addTransaction(input: TransactionInput): Promise<string | null> {
    const { error: err } = await addTransactionWithId(input)
    return err
  }

  async function updateTransaction(
    id: string,
    patch: Partial<TransactionInput>,
  ): Promise<string | null> {
    if (demo) {
      demoUpdateTransaction(id, patch)
      return null
    }
    const { error: err } = await supabase
      .from('finance_transactions')
      .update(patch)
      .eq('id', id)
    if (err) return err.message
    await load()
    return null
  }

  async function voidTransaction(
    id: string,
    reason: string,
  ): Promise<string | null> {
    const clean = reason.trim()
    if (!clean) return 'Alasan pembatalan wajib diisi.'
    if (demo) {
      try {
        demoVoidTransaction(id, clean)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal membatalkan transaksi'
      }
    }
    const { error: err } = await supabase.rpc('finance_void_transaction', {
      p_tx_id: id,
      p_reason: clean,
    })
    if (err) return err.message
    await load()
    return null
  }

  return {
    transactions,
    loading,
    error,
    reload: load,
    addTransaction,
    addTransactionWithId,
    updateTransaction,
    voidTransaction,
  }
}
