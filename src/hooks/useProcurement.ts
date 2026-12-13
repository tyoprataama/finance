import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/context/AuthContext'
import type {
  PrApprovalStatus,
  ProcItem,
  ProcItemInput,
  PurchaseOrder,
  PurchaseOrderInput,
  PurchaseRequest,
  PurchaseRequestInput,
  Quote,
  QuoteInput,
  StockLedgerEntry,
  Vendor,
  VendorInput,
  VendorPrice,
  VendorPriceInput,
} from '@/types'
import {
  demoArchiveItem,
  demoArchiveVendor,
  demoCreateItem,
  demoCreatePr,
  demoCreateVendor,
  demoDecidePr,
  demoIssuePo,
  demoRestoreItem,
  demoRestoreVendor,
  demoSaveQuotes,
  demoUpdateItem,
  demoUpdateVendor,
  demoUpsertVendorPrice,
  demoVoidPo,
  demoVoidPr,
  getDemoProcurement,
  subscribeDemo,
} from '@/lib/demo'

function mapProcurementError(err: { code?: string; message?: string } | null): string {
  if (!err) return 'Terjadi kesalahan.'
  const msg = err.message ?? ''
  if (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /does not exist|Could not find the table|schema cache/i.test(msg)
  ) {
    return 'Tabel Pengadaan belum tersedia. Jalankan Migrasi 04 di SQL Editor Supabase terlebih dahulu.'
  }
  return msg || 'Terjadi kesalahan.'
}

export function useProcurement(
  workspaceId: string | undefined,
  enabled: boolean,
) {
  const { user, demo } = useAuth()
  const [vendors, setVendors] = useState<Vendor[]>([])
  const [items, setItems] = useState<ProcItem[]>([])
  const [vendorPrices, setVendorPrices] = useState<VendorPrice[]>([])
  const [stockLedger, setStockLedger] = useState<StockLedgerEntry[]>([])
  const [prs, setPrs] = useState<PurchaseRequest[]>([])
  const [quotes, setQuotes] = useState<Quote[]>([])
  const [pos, setPos] = useState<PurchaseOrder[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const loadedWsRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!workspaceId || !enabled) {
      setVendors([])
      setItems([])
      setVendorPrices([])
      setStockLedger([])
      setPrs([])
      setQuotes([])
      setPos([])
      setError(null)
      setLoading(false)
      return
    }
    if (demo) {
      const d = getDemoProcurement(workspaceId)
      setVendors(d.vendors)
      setItems(d.items)
      setVendorPrices(d.vendorPrices)
      setStockLedger(d.stockLedger)
      setPrs(d.prs)
      setQuotes(d.quotes)
      setPos(d.pos)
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

    const [vRes, iRes, vpRes, stkRes, prRes, qRes, poRes] = await Promise.all([
      supabase
        .from('finance_vendors')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('name', { ascending: true }),
      supabase
        .from('finance_items')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('name', { ascending: true }),
      supabase
        .from('finance_vendor_prices')
        .select('*')
        .eq('workspace_id', workspaceId),
      supabase
        .from('finance_stock_ledger')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('finance_purchase_requests')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('finance_quotes')
        .select('*')
        .eq('workspace_id', workspaceId)
        .eq('is_active', true),
      supabase
        .from('finance_purchase_orders')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false }),
    ])

    const firstErr =
      vRes.error ||
      iRes.error ||
      vpRes.error ||
      stkRes.error ||
      prRes.error ||
      qRes.error ||
      poRes.error

    if (firstErr) {
      setError(mapProcurementError(firstErr))
      setLoading(false)
      return
    }

    setVendors((vRes.data ?? []) as Vendor[])
    setItems(
      ((iRes.data ?? []) as ProcItem[]).map((it) => ({
        ...it,
        ref_price: Number(it.ref_price),
        stock: Number(it.stock),
      })),
    )
    setVendorPrices(
      ((vpRes.data ?? []) as VendorPrice[]).map((vp) => ({
        ...vp,
        unit_price: Number(vp.unit_price),
        shipping: Number(vp.shipping),
        lead_days: Number(vp.lead_days),
        history: Array.isArray(vp.history)
          ? vp.history.map((h) => ({
              unit_price: Number(h.unit_price),
              shipping: Number(h.shipping),
              lead_days: h.lead_days != null ? Number(h.lead_days) : undefined,
              effective_date: h.effective_date,
            }))
          : [],
      })),
    )
    setStockLedger(
      ((stkRes.data ?? []) as StockLedgerEntry[]).map((s) => ({
        ...s,
        delta: Number(s.delta),
        stock_before: Number(s.stock_before),
        stock_after: Number(s.stock_after),
      })),
    )
    setPrs(
      ((prRes.data ?? []) as PurchaseRequest[]).map((p) => ({
        ...p,
        qty: Number(p.qty),
        ref_price: Number(p.ref_price),
      })),
    )
    setQuotes(
      ((qRes.data ?? []) as Quote[]).map((q) => ({
        ...q,
        unit_price: Number(q.unit_price),
        shipping: Number(q.shipping),
        lead_days: Number(q.lead_days),
      })),
    )
    setPos(
      ((poRes.data ?? []) as PurchaseOrder[]).map((po) => ({
        ...po,
        qty_ordered: Number(po.qty_ordered),
        unit_price: Number(po.unit_price),
        shipping: Number(po.shipping),
        total_amount: Number(po.total_amount),
      })),
    )

    loadedWsRef.current = workspaceId
    setLoading(false)
  }, [user, demo, workspaceId, enabled])

  useEffect(() => {
    void load()
    if (demo && workspaceId && enabled) {
      return subscribeDemo(() => {
        const d = getDemoProcurement(workspaceId)
        setVendors(d.vendors)
        setItems(d.items)
        setVendorPrices(d.vendorPrices)
        setStockLedger(d.stockLedger)
        setPrs(d.prs)
        setQuotes(d.quotes)
        setPos(d.pos)
      })
    }
  }, [load, demo, workspaceId, enabled])

  async function createVendor(input: VendorInput): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoCreateVendor(workspaceId, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menambah vendor'
      }
    }
    if (!user) return 'Sesi tidak aktif.'
    const { error: err } = await supabase.from('finance_vendors').insert({
      workspace_id: workspaceId,
      user_id: user.id,
      name: input.name.trim(),
      specialty: input.specialty?.trim() || null,
      city: input.city?.trim() || null,
      phone: input.phone?.trim() || null,
      payment_term: input.payment_term.trim() || 'Net 14',
    })
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function updateVendor(id: string, input: VendorInput): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoUpdateVendor(id, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal memperbarui vendor'
      }
    }
    const { error: err } = await supabase
      .from('finance_vendors')
      .update({
        name: input.name.trim(),
        specialty: input.specialty?.trim() || null,
        city: input.city?.trim() || null,
        phone: input.phone?.trim() || null,
        payment_term: input.payment_term.trim() || 'Net 14',
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('workspace_id', workspaceId)
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function archiveVendor(id: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      demoArchiveVendor(id)
      return null
    }
    const nowIso = new Date().toISOString()
    const { error: err } = await supabase
      .from('finance_vendors')
      .update({ archived_at: nowIso, updated_at: nowIso })
      .eq('id', id)
      .eq('workspace_id', workspaceId)
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function restoreVendor(id: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      demoRestoreVendor(id)
      return null
    }
    const nowIso = new Date().toISOString()
    const { error: err } = await supabase
      .from('finance_vendors')
      .update({ archived_at: null, updated_at: nowIso })
      .eq('id', id)
      .eq('workspace_id', workspaceId)
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function upsertVendorPrice(input: VendorPriceInput): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoUpsertVendorPrice(workspaceId, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menyimpan harga vendor'
      }
    }
    const { error: err } = await supabase.rpc('finance_upsert_vendor_price', {
      p_workspace_id: workspaceId,
      p_vendor_id: input.vendor_id,
      p_item_id: input.item_id,
      p_unit_price: input.unit_price,
      p_shipping: input.shipping,
      p_lead_days: input.lead_days,
      p_effective_date: input.effective_date,
    })
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function createItem(input: ProcItemInput): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoCreateItem(workspaceId, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menambah barang'
      }
    }
    const { error: err } = await supabase.rpc('finance_create_item', {
      p_workspace_id: workspaceId,
      p_name: input.name.trim(),
      p_category_name: input.category_name.trim(),
      p_expense_category_id: input.expense_category_id ?? null,
      p_unit: input.unit.trim() || 'unit',
      p_ref_price: input.ref_price,
      p_stock: input.stock,
    })
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function updateItem(
    id: string,
    input: Omit<ProcItemInput, 'stock'>,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoUpdateItem(id, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal memperbarui barang'
      }
    }
    const { error: err } = await supabase
      .from('finance_items')
      .update({
        name: input.name.trim(),
        category_name: input.category_name.trim() || 'Operasional',
        expense_category_id: input.expense_category_id ?? null,
        unit: input.unit.trim() || 'unit',
        ref_price: Math.round(Number(input.ref_price)),
        updated_at: new Date().toISOString(),
      })
      .eq('id', id)
      .eq('workspace_id', workspaceId)
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function archiveItem(id: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      demoArchiveItem(id)
      return null
    }
    const nowIso = new Date().toISOString()
    const { error: err } = await supabase
      .from('finance_items')
      .update({ archived_at: nowIso, updated_at: nowIso })
      .eq('id', id)
      .eq('workspace_id', workspaceId)
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function restoreItem(id: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      demoRestoreItem(id)
      return null
    }
    const nowIso = new Date().toISOString()
    const { error: err } = await supabase
      .from('finance_items')
      .update({ archived_at: null, updated_at: nowIso })
      .eq('id', id)
      .eq('workspace_id', workspaceId)
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function createPr(
    input: PurchaseRequestInput,
  ): Promise<{ id: string | null; error: string | null }> {
    if (!workspaceId || !enabled) {
      return { id: null, error: 'Hanya tersedia di buku Bisnis.' }
    }
    if (demo) {
      try {
        const id = demoCreatePr(workspaceId, input)
        return { id, error: null }
      } catch (e) {
        return {
          id: null,
          error: e instanceof Error ? e.message : 'Gagal membuat permintaan',
        }
      }
    }
    const { data, error: err } = await supabase.rpc('finance_create_pr', {
      p_workspace_id: workspaceId,
      p_item_id: input.item_id,
      p_qty: input.qty,
      p_date: input.date,
      p_need_date: input.need_date,
      p_requester: input.requester.trim(),
      p_approver: input.approver.trim(),
      p_note: input.note?.trim() || null,
    })
    if (err) return { id: null, error: mapProcurementError(err) }
    await load()
    return { id: (data as string) ?? null, error: null }
  }

  async function saveQuotes(
    prId: string,
    quotesInput: QuoteInput[],
    reasonNonCheapest: string | null,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoSaveQuotes(prId, quotesInput, reasonNonCheapest)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menyimpan penawaran'
      }
    }
    const { error: err } = await supabase.rpc('finance_save_quotes', {
      p_pr_id: prId,
      p_quotes: quotesInput,
      p_reason_non_cheapest: reasonNonCheapest?.trim() || null,
    })
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function decidePr(
    prId: string,
    decision: Extract<PrApprovalStatus, 'approved' | 'rejected'>,
    note?: string | null,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoDecidePr(prId, decision, note)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menyimpan persetujuan'
      }
    }
    const { error: err } = await supabase.rpc('finance_decide_pr', {
      p_pr_id: prId,
      p_decision: decision,
      p_note: note?.trim() || null,
    })
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function issuePo(
    prId: string,
    input: PurchaseOrderInput,
  ): Promise<{ id: string | null; error: string | null }> {
    if (!workspaceId || !enabled) {
      return { id: null, error: 'Hanya tersedia di buku Bisnis.' }
    }
    if (demo) {
      try {
        const id = demoIssuePo(prId, input)
        return { id, error: null }
      } catch (e) {
        return {
          id: null,
          error: e instanceof Error ? e.message : 'Gagal menerbitkan PO',
        }
      }
    }
    const { data, error: err } = await supabase.rpc('finance_issue_po', {
      p_pr_id: prId,
      p_date: input.date,
      p_eta_date: input.eta_date,
      p_ship_to: input.ship_to?.trim() || null,
      p_receive_terms: input.receive_terms?.trim() || null,
    })
    if (err) return { id: null, error: mapProcurementError(err) }
    await load()
    return { id: (data as string) ?? null, error: null }
  }

  async function voidPr(prId: string, reason: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoVoidPr(prId, reason)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal membatalkan PR'
      }
    }
    const { error: err } = await supabase.rpc('finance_void_pr', {
      p_pr_id: prId,
      p_reason: reason.trim(),
    })
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function voidPo(poId: string, reason: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di buku Bisnis.'
    if (demo) {
      try {
        demoVoidPo(poId, reason)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal membatalkan PO'
      }
    }
    const { error: err } = await supabase.rpc('finance_void_po', {
      p_po_id: poId,
      p_reason: reason.trim(),
    })
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  return {
    vendors,
    items,
    vendorPrices,
    stockLedger,
    prs,
    quotes,
    pos,
    loading,
    error,
    reload: load,
    createVendor,
    updateVendor,
    archiveVendor,
    restoreVendor,
    upsertVendorPrice,
    createItem,
    updateItem,
    archiveItem,
    restoreItem,
    createPr,
    saveQuotes,
    decidePr,
    issuePo,
    voidPr,
    voidPo,
  }
}
