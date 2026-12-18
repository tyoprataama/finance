import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/context/AuthContext'
import { calculateReceiptTotals } from '@/utils/receipt'
import type { ReceiptStockItem } from '@/utils/stock'
import { isMissingSchemaError } from '@/hooks/useProcurement'
import type { Receipt, ReceiptInput } from '@/types'
import {
  demoCreateReceipt,
  demoMarkReceiptPaid,
  demoVoidReceipt,
  getDemoProcurement,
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
  // Barang yang bisa dipilih di baris nota; kosong bila Migrasi 11 belum dijalankan
  const [stockItems, setStockItems] = useState<ReceiptStockItem[]>([])
  const [stockNotice, setStockNotice] = useState<string | null>(null)
  const loadedWsRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!workspaceId || !enabled) {
      setReceipts([])
      setStockItems([])
      setStockNotice(null)
      setLoading(false)
      return
    }
    if (demo) {
      setReceipts(getDemoReceipts(workspaceId))
      setStockItems(getDemoProcurement(workspaceId).items)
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

    const [{ data, error: err }, itemRes] = await Promise.all([
      supabase
        .from('finance_receipts')
        .select('*, items:finance_receipt_items(*)')
        .eq('workspace_id', workspaceId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false }),
      // avg_cost ikut diminta supaya pilihan Barang baru muncul setelah Migrasi 11:
      // fungsi nota yang lama tidak memotong stok
      supabase
        .from('finance_items')
        .select('id, name, unit, stock, archived_at, avg_cost')
        .eq('workspace_id', workspaceId)
        .order('name', { ascending: true }),
    ])

    setStockItems(
      ((itemRes.data ?? []) as ReceiptStockItem[]).map((it) => ({
        ...it,
        stock: Number(it.stock),
      })),
    )
    setStockNotice(
      !itemRes.error
        ? null
        : isMissingSchemaError(itemRes.error)
          ? 'Memilih Barang di Nota (memotong stok) memerlukan Migrasi 11. Nota biasa tetap bisa dibuat.'
          : `Daftar barang gagal dimuat: ${itemRes.error.message}`,
    )

    if (err) {
      setError(err.message)
    } else {
      const normalized = ((data ?? []) as Receipt[]).map((r) => ({
        ...r,
        discount: Number(r.discount),
        tax_rate: Number(r.tax_rate),
        cash_received: r.cash_received != null ? Number(r.cash_received) : null,
        items: [...(r.items ?? [])]
          .sort((a, b) => a.position - b.position)
          .map((it) => ({
            ...it,
            qty: Number(it.qty),
            unit_price: Number(it.unit_price),
            unit_cost: it.unit_cost != null ? Number(it.unit_cost) : null,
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
      return subscribeDemo(() => {
        setReceipts(getDemoReceipts(workspaceId))
        setStockItems(getDemoProcurement(workspaceId).items)
      })
    }
  }, [load, demo, workspaceId, enabled])

  async function createReceipt(
    input: ReceiptInput,
  ): Promise<{ id: string | null; error: string | null; warning?: string | null }> {
    if (!workspaceId || !enabled) {
      return { id: null, error: 'Nota hanya tersedia di saku Bisnis.' }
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

    const totals = calculateReceiptTotals(
      input.items,
      input.discount,
      input.tax_rate,
      input.doc_type,
    )
    const cashReceived =
      input.payment_method === 'cash' && input.cash_received != null
        ? Math.round(Number(input.cash_received))
        : null
    if (cashReceived != null) {
      if (!Number.isFinite(cashReceived) || cashReceived < 0) {
        return { id: null, error: 'Uang diterima tidak boleh negatif.' }
      }
      if (input.status === 'paid' && cashReceived < totals.total) {
        return { id: null, error: 'Uang diterima kurang dari total nota.' }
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
        ...(it.item_id && { item_id: it.item_id }),
      })),
    })
    if (err) return { id: null, error: err.message }

    const receiptId = (data as string) ?? null
    if (receiptId && cashReceived != null) {
      const { error: cashErr } = await supabase.rpc(
        'finance_set_receipt_cash_received',
        {
          p_receipt_id: receiptId,
          p_cash_received: cashReceived,
        },
      )
      if (cashErr) {
        const msg = cashErr.message ?? ''
        const missingMigration =
          cashErr.code === '42883' ||
          cashErr.code === 'PGRST202' ||
          /could not find the function|does not exist/i.test(msg)
        await load()
        if (missingMigration) {
          return {
            id: receiptId,
            error: null,
            warning:
              'Nota tersimpan, namun uang diterima membutuhkan Migrasi 04.',
          }
        }
        return { id: receiptId, error: msg }
      }
    }

    await load()
    return { id: receiptId, error: null }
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
    stockItems,
    stockNotice,
    loading,
    error,
    reload: load,
    createReceipt,
    markReceiptPaid,
    voidReceipt,
  }
}
