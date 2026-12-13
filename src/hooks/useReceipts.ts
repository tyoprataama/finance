import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/context/AuthContext'
import type { Receipt, ReceiptInput } from '@/types'
import {
  demoCreateReceipt,
  demoMarkReceiptPaid,
  demoVoidReceipt,
  getDemoReceipts,
  subscribeDemo,
} from '@/lib/demo'

export function useReceipts(
  workspaceId: string | undefined,
  enabled: boolean,
) {
  const { user, demo } = useAuth()
  const [receipts, setReceipts] = useState<Receipt[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loadedWsRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!workspaceId || !enabled) {
      setReceipts([])
      setLoading(false)
      return
    }
    if (demo) {
      setReceipts(getDemoReceipts(workspaceId))
      setError(null)
      loadedWsRef.current = workspaceId
      setLoading(false)
      return
    }
    if (!user) {
      setLoading(false)
      return
    }
    setError(null)
    if (loadedWsRef.current !== workspaceId) setLoading(true)

    const { data, error: err } = await supabase
      .from('finance_receipts')
      .select('*, items:finance_receipt_items(*)')
      .eq('workspace_id', workspaceId)
      .order('date', { ascending: false })
      .order('created_at', { ascending: false })

    if (err) {
      setError(err.message)
    } else {
      const normalized = ((data ?? []) as Receipt[]).map((r) => ({
        ...r,
        discount: Number(r.discount),
        tax_rate: Number(r.tax_rate),
        items: [...(r.items ?? [])]
          .sort((a, b) => a.position - b.position)
          .map((it) => ({
            ...it,
            qty: Number(it.qty),
            unit_price: Number(it.unit_price),
          })),
      }))
      setReceipts(normalized)
      loadedWsRef.current = workspaceId
    }
    setLoading(false)
  }, [user, demo, workspaceId, enabled])

  useEffect(() => {
    void load()
    if (demo && workspaceId && enabled) {
      return subscribeDemo(() => setReceipts(getDemoReceipts(workspaceId)))
    }
  }, [load, demo, workspaceId, enabled])

  async function createReceipt(
    input: ReceiptInput,
  ): Promise<{ id: string | null; error: string | null }> {
    if (!workspaceId || !enabled) {
      return { id: null, error: 'Nota hanya tersedia di buku Bisnis.' }
    }
    if (demo) {
      try {
        const id = demoCreateReceipt(workspaceId, input)
        return { id, error: null }
      } catch (e) {
        return {
          id: null,
          error: e instanceof Error ? e.message : 'Gagal membuat nota',
        }
      }
    }
    const { data, error: err } = await supabase.rpc('finance_create_receipt', {
      p_workspace_id: workspaceId,
      p_doc_type: input.doc_type,
      p_date: input.date,
      p_customer_name: input.customer_name ?? null,
      p_payment_method: input.payment_method,
      p_status: input.status,
      p_discount: input.discount,
      p_tax_rate: input.tax_rate,
      p_due_date: input.due_date ?? null,
      p_customer_address: input.customer_address ?? null,
      p_customer_tax_id: input.customer_tax_id ?? null,
      p_note: input.note ?? null,
      p_items: input.items.map((it) => ({
        name: it.name,
        unit: it.unit ?? null,
        qty: it.qty,
        unit_price: it.unit_price,
      })),
    })
    if (err) return { id: null, error: err.message }
    await load()
    return { id: (data as string) ?? null, error: null }
  }

  async function markReceiptPaid(id: string): Promise<string | null> {
    if (demo) {
      demoMarkReceiptPaid(id)
      return null
    }
    const { error: err } = await supabase.rpc('finance_mark_receipt_paid', {
      p_receipt_id: id,
    })
    if (err) return err.message
    await load()
    return null
  }

  async function voidReceipt(id: string, reason: string): Promise<string | null> {
    const clean = reason.trim()
    if (!clean) return 'Alasan pembatalan wajib diisi.'
    if (demo) {
      try {
        demoVoidReceipt(id, clean)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal membatalkan nota'
      }
    }
    const { error: err } = await supabase.rpc('finance_void_receipt', {
      p_receipt_id: id,
      p_reason: clean,
    })
    if (err) return err.message
    await load()
    return null
  }

  return {
    receipts,
    loading,
    error,
    reload: load,
    createReceipt,
    markReceiptPaid,
    voidReceipt,
  }
}
