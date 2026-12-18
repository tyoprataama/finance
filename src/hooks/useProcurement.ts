import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/context/AuthContext'
import type {
  FxFields,
  GoodsReceipt,
  GoodsReceiptInput,
  PrApprovalStatus,
  ProcurementBudget,
  ProcurementBudgetInput,
  ProcItem,
  ProcItemInput,
  PurchaseOrder,
  PurchaseOrderInput,
  PurchaseRequest,
  PurchaseRequestInput,
  Quote,
  QuoteInput,
  StockLedgerEntry,
  StockMovement,
  StockOpnameInput,
  StockOutInput,
  Vendor,
  VendorInput,
  VendorInvoice,
  VendorInvoiceInput,
  VendorInvoiceResolution,
  VendorPayment,
  VendorPaymentInput,
  VendorPrice,
  VendorPriceInput,
} from '@/types'
import { todayISO } from '@/utils/format'
import { calcReorderPlans, type ReorderInput } from '@/utils/stock'
import {
  demoArchiveItem,
  demoArchiveVendor,
  demoClosePoShort,
  demoCreateGrn,
  demoCreateItem,
  demoCreatePr,
  demoCreateStockOpname,
  demoCreateStockOut,
  demoCreateVendor,
  demoDecidePr,
  demoIssuePo,
  demoPayVendorInvoice,
  demoResolveVendorInvoice,
  demoRestoreItem,
  demoRestoreVendor,
  demoSaveQuotes,
  demoSaveVendorInvoice,
  demoUpdateItem,
  demoUpdateVendor,
  demoUpsertProcurementBudget,
  demoUpsertVendorPrice,
  demoVoidGrn,
  demoVoidPo,
  demoVoidPr,
  demoVoidStockMovement,
  demoVoidVendorPayment,
  getDemoProcurement,
  subscribeDemo,
} from '@/lib/demo'

import { DEFAULT_COUNTRY, currencyOf, isForeign } from '@/utils/currency'

const FX_MIGRATION_HINT =
  'Fitur negara dan mata uang vendor belum tersedia. Jalankan Migrasi 10 di SQL Editor Supabase terlebih dahulu.'

const numOrNull = (v: number | null | undefined) => (v == null ? null : Number(v))

/** Kolom Migrasi 10; baris tanpa kolom ini dianggap rupiah. */
function fxFields(row: FxFields): Required<FxFields> {
  return {
    currency: currencyOf(row),
    fx_rate: numOrNull(row.fx_rate),
    unit_price_fx: numOrNull(row.unit_price_fx),
    shipping_fx: numOrNull(row.shipping_fx),
  }
}

export function isMissingSchemaError(
  err: { code?: string; message?: string } | null,
): boolean {
  if (!err) return false
  const msg = err.message ?? ''
  return (
    err.code === '42P01' ||
    err.code === '42883' ||
    err.code === 'PGRST202' ||
    err.code === 'PGRST205' ||
    /does not exist|Could not find the (table|function)|schema cache/i.test(msg)
  )
}

function mapProcurementError(
  err: { code?: string; message?: string } | null,
  migrationHint: '04' | '05' | '06' | '07' = '04',
): string {
  if (!err) return 'Terjadi kesalahan.'
  if (isMissingSchemaError(err)) {
    if (migrationHint === '07') {
      return 'Fitur stok keluar, stok opname, dan stok minimum belum tersedia. Jalankan Migrasi 07 di SQL Editor Supabase terlebih dahulu.'
    }
    if (migrationHint === '06') {
      return 'Fitur pagu pengadaan belum tersedia. Jalankan Migrasi 06 di SQL Editor Supabase terlebih dahulu.'
    }
    return migrationHint === '05'
      ? 'Fitur Penerimaan, Tagihan, dan Pembayaran belum tersedia. Jalankan Migrasi 05 di SQL Editor Supabase terlebih dahulu.'
      : 'Tabel Pengadaan belum tersedia. Jalankan Migrasi 04 di SQL Editor Supabase terlebih dahulu.'
  }
  return err.message || 'Terjadi kesalahan.'
}

/** Titik pesan ulang semua barang; satu sumber untuk Barang, Permintaan, dan Ringkasan. */
export function useReorderPlans(data: Omit<ReorderInput, 'today'>) {
  const { items, receipts, stockMovements, pos, grns, vendorPrices } = data
  return useMemo(
    () =>
      calcReorderPlans({
        items,
        receipts,
        stockMovements,
        pos,
        grns,
        vendorPrices,
        today: todayISO(),
      }),
    [items, receipts, stockMovements, pos, grns, vendorPrices],
  )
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
  const [grns, setGrns] = useState<GoodsReceipt[]>([])
  const [vendorInvoices, setVendorInvoices] = useState<VendorInvoice[]>([])
  const [vendorPayments, setVendorPayments] = useState<VendorPayment[]>([])
  const [budgets, setBudgets] = useState<ProcurementBudget[]>([])
  const [stockMovements, setStockMovements] = useState<StockMovement[]>([])
  const [execSchemaMissing, setExecSchemaMissing] = useState(false)
  const [budgetSchemaMissing, setBudgetSchemaMissing] = useState(false)
  const [stockSchemaMissing, setStockSchemaMissing] = useState(false)
  const [fxSchemaMissing, setFxSchemaMissing] = useState(false)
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
      setGrns([])
      setVendorInvoices([])
      setVendorPayments([])
      setBudgets([])
      setStockMovements([])
      setExecSchemaMissing(false)
      setBudgetSchemaMissing(false)
      setStockSchemaMissing(false)
      setFxSchemaMissing(false)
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
      setGrns(d.grns)
      setVendorInvoices(d.vendorInvoices)
      setVendorPayments(d.vendorPayments)
      setBudgets(d.budgets)
      setStockMovements(d.stockMovements)
      setExecSchemaMissing(false)
      setBudgetSchemaMissing(false)
      setStockSchemaMissing(false)
      setFxSchemaMissing(false)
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

    const [
      vRes,
      iRes,
      vpRes,
      stkRes,
      prRes,
      qRes,
      poRes,
      grnRes,
      vinvRes,
      vpayRes,
      budRes,
      movRes,
      fxRes,
    ] = await Promise.all([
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
      supabase
        .from('finance_goods_receipts')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('finance_vendor_invoices')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('finance_vendor_payments')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase
        .from('finance_procurement_budgets')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('category_name', { ascending: true }),
      supabase
        .from('finance_stock_movements')
        .select('*')
        .eq('workspace_id', workspaceId)
        .order('date', { ascending: false })
        .order('created_at', { ascending: false }),
      supabase.from('finance_vendors').select('currency').limit(1),
    ])
    setFxSchemaMissing(isMissingSchemaError(fxRes.error))

    const firstCoreErr =
      vRes.error ||
      iRes.error ||
      vpRes.error ||
      stkRes.error ||
      prRes.error ||
      qRes.error ||
      poRes.error

    if (firstCoreErr) {
      setError(mapProcurementError(firstCoreErr, '04'))
      setLoading(false)
      return
    }

    const execErrors = [grnRes.error, vinvRes.error, vpayRes.error].filter(Boolean)
    if (execErrors.length > 0) {
      if (execErrors.every((e) => isMissingSchemaError(e))) {
        setExecSchemaMissing(true)
        setGrns([])
        setVendorInvoices([])
        setVendorPayments([])
      } else {
        setError(mapProcurementError(execErrors[0] ?? null, '05'))
        setLoading(false)
        return
      }
    } else {
      setExecSchemaMissing(false)
      setGrns(
        ((grnRes.data ?? []) as GoodsReceipt[]).map((g) => ({
          ...g,
          qty_received: Number(g.qty_received),
          qty_rejected: Number(g.qty_rejected),
        })),
      )
      setVendorInvoices(
        ((vinvRes.data ?? []) as VendorInvoice[]).map((vi) => ({
          ...vi,
          qty_billed: Number(vi.qty_billed),
          unit_price: Number(vi.unit_price),
          shipping: Number(vi.shipping),
          total_amount: Number(vi.total_amount),
          unit_price_fx: numOrNull(vi.unit_price_fx),
          shipping_fx: numOrNull(vi.shipping_fx),
          total_fx: numOrNull(vi.total_fx),
        })),
      )
      setVendorPayments(
        ((vpayRes.data ?? []) as VendorPayment[]).map((vp) => ({
          ...vp,
          amount: Number(vp.amount),
          fx_rate: numOrNull(vp.fx_rate),
        })),
      )
    }

    if (budRes.error) {
      if (isMissingSchemaError(budRes.error)) {
        setBudgetSchemaMissing(true)
        setBudgets([])
      } else {
        setError(mapProcurementError(budRes.error, '06'))
        setLoading(false)
        return
      }
    } else {
      setBudgetSchemaMissing(false)
      setBudgets(
        ((budRes.data ?? []) as ProcurementBudget[]).map((b) => ({
          ...b,
          budget_amount: Number(b.budget_amount),
        })),
      )
    }

    if (movRes.error) {
      if (isMissingSchemaError(movRes.error)) {
        setStockSchemaMissing(true)
        setStockMovements([])
      } else {
        setError(mapProcurementError(movRes.error, '07'))
        setLoading(false)
        return
      }
    } else {
      setStockSchemaMissing(false)
      setStockMovements(
        ((movRes.data ?? []) as StockMovement[]).map((m) => ({
          ...m,
          qty: Number(m.qty),
          delta: Number(m.delta),
          stock_before: Number(m.stock_before),
          stock_after: Number(m.stock_after),
        })),
      )
    }

    setVendors((vRes.data ?? []) as Vendor[])
    setItems(
      ((iRes.data ?? []) as ProcItem[]).map((it) => ({
        ...it,
        ref_price: Number(it.ref_price),
        stock: Number(it.stock),
        min_stock: Number(it.min_stock ?? 0),
        avg_cost: numOrNull(it.avg_cost),
      })),
    )
    setVendorPrices(
      ((vpRes.data ?? []) as VendorPrice[]).map((vp) => ({
        ...vp,
        unit_price: Number(vp.unit_price),
        shipping: Number(vp.shipping),
        lead_days: Number(vp.lead_days),
        ...fxFields(vp),
        history: Array.isArray(vp.history)
          ? vp.history.map((h) => ({
              unit_price: Number(h.unit_price),
              shipping: Number(h.shipping),
              lead_days: h.lead_days != null ? Number(h.lead_days) : undefined,
              effective_date: h.effective_date,
              ...fxFields(h),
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
        ...fxFields(q),
      })),
    )
    setPos(
      ((poRes.data ?? []) as PurchaseOrder[]).map((po) => ({
        ...po,
        qty_ordered: Number(po.qty_ordered),
        unit_price: Number(po.unit_price),
        shipping: Number(po.shipping),
        total_amount: Number(po.total_amount),
        ...fxFields(po),
        total_fx: numOrNull(po.total_fx),
        closed_short: Boolean(po.closed_short),
        close_reason: po.close_reason ?? null,
        closed_at: po.closed_at ?? null,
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
        setGrns(d.grns)
        setVendorInvoices(d.vendorInvoices)
        setVendorPayments(d.vendorPayments)
        setBudgets(d.budgets)
        setStockMovements(d.stockMovements)
      })
    }
  }, [load, demo, workspaceId, enabled])

  /** Kolom negara & mata uang, atau pesan bila Migrasi 10 belum dijalankan. */
  function vendorFxColumns(input: VendorInput): {
    columns: { country?: string; currency?: string }
    error: string | null
  } {
    const country = input.country?.trim() || DEFAULT_COUNTRY
    if (!fxSchemaMissing) return { columns: { country, currency: currencyOf(input) }, error: null }
    const needsFx = isForeign(input) || country !== DEFAULT_COUNTRY
    return { columns: {}, error: needsFx ? FX_MIGRATION_HINT : null }
  }

  async function createVendor(input: VendorInput): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoCreateVendor(workspaceId, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menambah vendor'
      }
    }
    if (!user) return 'Sesi tidak aktif.'
    const fx = vendorFxColumns(input)
    if (fx.error) return fx.error
    const { error: err } = await supabase.from('finance_vendors').insert({
      ...fx.columns,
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoUpdateVendor(id, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal memperbarui vendor'
      }
    }
    const fx = vendorFxColumns(input)
    if (fx.error) return fx.error
    const { error: err } = await supabase
      .from('finance_vendors')
      .update({
        ...fx.columns,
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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
      // Tanpa kurs, panggilan sama dengan sebelum Migrasi 10
      ...(input.fx_rate != null && { p_fx_rate: input.fx_rate }),
    })
    if (err) return mapProcurementError(err)
    await load()
    return null
  }

  async function createItem(input: ProcItemInput): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoCreateItem(workspaceId, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menambah barang'
      }
    }
    const minStock = Math.round((Number(input.min_stock ?? 0) || 0) * 100) / 100
    if (minStock > 0 && stockSchemaMissing) {
      return mapProcurementError({ code: '42P01' }, '07')
    }
    const { data, error: err } = await supabase.rpc('finance_create_item', {
      p_workspace_id: workspaceId,
      p_name: input.name.trim(),
      p_category_name: input.category_name.trim(),
      p_expense_category_id: input.expense_category_id ?? null,
      p_unit: input.unit.trim() || 'unit',
      p_ref_price: input.ref_price,
      p_stock: input.stock,
    })
    if (err) return mapProcurementError(err)
    const newItemId = (data as string | null) ?? null
    if (minStock > 0 && newItemId) {
      const { error: minErr } = await supabase.rpc(
        'finance_set_item_min_stock',
        {
          p_item_id: newItemId,
          p_min_stock: minStock,
        },
      )
      if (minErr) {
        await load()
        return mapProcurementError(minErr, '07')
      }
    }
    await load()
    return null
  }

  async function updateItem(
    id: string,
    input: Omit<ProcItemInput, 'stock'>,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoUpdateItem(id, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal memperbarui barang'
      }
    }
    const existingItem = items.find((it) => it.id === id)
    const wantsMinUpdate = input.min_stock !== undefined
    const nextMinStock = wantsMinUpdate
      ? Math.round((Number(input.min_stock) || 0) * 100) / 100
      : 0
    const minChanged =
      wantsMinUpdate && nextMinStock !== Number(existingItem?.min_stock ?? 0)
    if (minChanged && stockSchemaMissing) {
      return mapProcurementError({ code: '42P01' }, '07')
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
    if (minChanged) {
      const { error: minErr } = await supabase.rpc(
        'finance_set_item_min_stock',
        {
          p_item_id: id,
          p_min_stock: nextMinStock,
        },
      )
      if (minErr) {
        await load()
        return mapProcurementError(minErr, '07')
      }
    }
    await load()
    return null
  }

  async function archiveItem(id: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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
      return { id: null, error: 'Hanya tersedia di saku Bisnis.' }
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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
      return { id: null, error: 'Hanya tersedia di saku Bisnis.' }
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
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

  async function createGrn(
    poId: string,
    input: GoodsReceiptInput,
  ): Promise<{ id: string | null; error: string | null }> {
    if (!workspaceId || !enabled) {
      return { id: null, error: 'Hanya tersedia di saku Bisnis.' }
    }
    if (demo) {
      try {
        const id = demoCreateGrn(poId, input)
        return { id, error: null }
      } catch (e) {
        return {
          id: null,
          error: e instanceof Error ? e.message : 'Gagal mencatat penerimaan',
        }
      }
    }
    const { data, error: err } = await supabase.rpc('finance_create_grn', {
      p_po_id: poId,
      p_date: input.date,
      p_qty_received: input.qty_received,
      p_qty_rejected: input.qty_rejected,
      p_note: input.note?.trim() || null,
    })
    if (err) return { id: null, error: mapProcurementError(err, '05') }
    await load()
    return { id: (data as string) ?? null, error: null }
  }

  async function voidGrn(grnId: string, reason: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoVoidGrn(grnId, reason)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal membatalkan penerimaan'
      }
    }
    const { error: err } = await supabase.rpc('finance_void_grn', {
      p_grn_id: grnId,
      p_reason: reason.trim(),
    })
    if (err) return mapProcurementError(err, '05')
    await load()
    return null
  }

  async function closePoShort(poId: string, reason: string): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoClosePoShort(poId, reason)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menutup sisa PO'
      }
    }
    const { error: err } = await supabase.rpc('finance_close_po_short', {
      p_po_id: poId,
      p_reason: reason.trim(),
    })
    if (err) return mapProcurementError(err, '05')
    await load()
    return null
  }

  async function saveVendorInvoice(
    poId: string,
    input: VendorInvoiceInput,
  ): Promise<{ id: string | null; error: string | null }> {
    if (!workspaceId || !enabled) {
      return { id: null, error: 'Hanya tersedia di saku Bisnis.' }
    }
    if (demo) {
      try {
        const id = demoSaveVendorInvoice(poId, input)
        return { id, error: null }
      } catch (e) {
        return {
          id: null,
          error: e instanceof Error ? e.message : 'Gagal menyimpan tagihan',
        }
      }
    }
    const { data, error: err } = await supabase.rpc(
      'finance_save_vendor_invoice',
      {
        p_po_id: poId,
        p_invoice_number: input.invoice_number.trim(),
        p_date: input.date,
        p_qty_billed: input.qty_billed,
        p_unit_price: input.unit_price,
        p_shipping: input.shipping,
      },
    )
    if (err) return { id: null, error: mapProcurementError(err, '05') }
    await load()
    return { id: (data as string) ?? null, error: null }
  }

  async function resolveVendorInvoice(
    invoiceId: string,
    resolution: Extract<
      VendorInvoiceResolution,
      'revision_requested' | 'approved_variance'
    >,
    reason: string,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoResolveVendorInvoice(invoiceId, resolution, reason)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menyimpan keputusan selisih'
      }
    }
    const { error: err } = await supabase.rpc(
      'finance_resolve_vendor_invoice',
      {
        p_invoice_id: invoiceId,
        p_resolution: resolution,
        p_reason: reason.trim(),
      },
    )
    if (err) return mapProcurementError(err, '05')
    await load()
    return null
  }

  async function payVendorInvoice(
    poId: string,
    input: VendorPaymentInput,
  ): Promise<{ id: string | null; error: string | null }> {
    if (!workspaceId || !enabled) {
      return { id: null, error: 'Hanya tersedia di saku Bisnis.' }
    }
    if (demo) {
      try {
        const id = demoPayVendorInvoice(poId, input)
        return { id, error: null }
      } catch (e) {
        return {
          id: null,
          error: e instanceof Error ? e.message : 'Gagal mencatat pembayaran',
        }
      }
    }
    const { data, error: err } = await supabase.rpc(
      'finance_pay_vendor_invoice',
      {
        p_po_id: poId,
        p_date: input.date,
        p_payment_method: input.payment_method,
        p_note: input.note?.trim() || null,
        ...(input.fx_rate != null && { p_fx_rate: input.fx_rate }),
      },
    )
    if (err) return { id: null, error: mapProcurementError(err, '05') }
    await load()
    return { id: (data as string) ?? null, error: null }
  }

  async function voidVendorPayment(
    paymentId: string,
    reason: string,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoVoidVendorPayment(paymentId, reason)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal membatalkan pembayaran'
      }
    }
    const { error: err } = await supabase.rpc('finance_void_vendor_payment', {
      p_payment_id: paymentId,
      p_reason: reason.trim(),
    })
    if (err) return mapProcurementError(err, '05')
    await load()
    return null
  }

  async function upsertBudget(
    input: ProcurementBudgetInput,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoUpsertProcurementBudget(workspaceId, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal menyimpan pagu anggaran'
      }
    }
    const { error: err } = await supabase.rpc(
      'finance_upsert_procurement_budget',
      {
        p_workspace_id: workspaceId,
        p_category_name: input.category_name.trim(),
        p_budget_amount: input.budget_amount,
      },
    )
    if (err) return mapProcurementError(err, '06')
    await load()
    return null
  }

  async function createStockOut(input: StockOutInput): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoCreateStockOut(workspaceId, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal mencatat barang keluar'
      }
    }
    const { error: err } = await supabase.rpc('finance_create_stock_out', {
      p_workspace_id: workspaceId,
      p_item_id: input.item_id,
      p_date: input.date,
      p_qty: input.qty,
      p_reason_code: input.reason_code,
      p_note: input.note?.trim() || null,
    })
    if (err) return mapProcurementError(err, '07')
    await load()
    return null
  }

  async function createStockOpname(
    input: StockOpnameInput,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoCreateStockOpname(workspaceId, input)
        return null
      } catch (e) {
        return e instanceof Error ? e.message : 'Gagal mencatat stok opname'
      }
    }
    const { error: err } = await supabase.rpc('finance_create_stock_opname', {
      p_workspace_id: workspaceId,
      p_item_id: input.item_id,
      p_date: input.date,
      p_physical_stock: input.physical_stock,
      p_note: input.note?.trim() || null,
    })
    if (err) return mapProcurementError(err, '07')
    await load()
    return null
  }

  async function voidStockMovement(
    movementId: string,
    reason: string,
  ): Promise<string | null> {
    if (!workspaceId || !enabled) return 'Hanya tersedia di saku Bisnis.'
    if (demo) {
      try {
        demoVoidStockMovement(movementId, reason)
        return null
      } catch (e) {
        return e instanceof Error
          ? e.message
          : 'Gagal membatalkan mutasi stok'
      }
    }
    const { error: err } = await supabase.rpc('finance_void_stock_movement', {
      p_movement_id: movementId,
      p_reason: reason.trim(),
    })
    if (err) return mapProcurementError(err, '07')
    await load()
    return null
  }

  return {
    vendors,
    items,
    vendorPrices,
    stockLedger,
    stockMovements,
    prs,
    quotes,
    pos,
    grns,
    vendorInvoices,
    vendorPayments,
    budgets,
    execSchemaMissing,
    budgetSchemaMissing,
    stockSchemaMissing,
    fxSchemaMissing,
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
    createStockOut,
    createStockOpname,
    voidStockMovement,
    createPr,
    saveQuotes,
    decidePr,
    issuePo,
    voidPr,
    voidPo,
    createGrn,
    voidGrn,
    closePoShort,
    saveVendorInvoice,
    resolveVendorInvoice,
    payVendorInvoice,
    voidVendorPayment,
    upsertBudget,
  }
}

function buildPoByTxIdMap(
  pos: Array<Pick<PurchaseOrder, 'id' | 'number'>>,
  payments: Array<Pick<VendorPayment, 'po_id' | 'transaction_id' | 'voided_at'>>,
): Record<string, string> {
  const poNumById = new Map(pos.map((po) => [po.id, po.number]))
  const map: Record<string, string> = {}
  for (const p of payments) {
    if (!p.voided_at && p.transaction_id) {
      const num = poNumById.get(p.po_id)
      if (num) map[p.transaction_id] = num
    }
  }
  return map
}

export function usePoPaymentLinks(
  workspaceId: string | undefined,
  enabled: boolean,
) {
  const { user, demo } = useAuth()
  const [poByTxId, setPoByTxId] = useState<Record<string, string>>({})

  const load = useCallback(async () => {
    if (!workspaceId || !enabled) {
      setPoByTxId({})
      return
    }
    if (demo) {
      const d = getDemoProcurement(workspaceId)
      setPoByTxId(buildPoByTxIdMap(d.pos, d.vendorPayments))
      return
    }
    if (!user) return

    const { data: pays, error: payErr } = await supabase
      .from('finance_vendor_payments')
      .select('transaction_id, po_id, voided_at')
      .eq('workspace_id', workspaceId)
      .is('voided_at', null)
      .not('transaction_id', 'is', null)

    if (payErr || !pays || pays.length === 0) {
      setPoByTxId({})
      return
    }

    const payRows = pays as Array<{
      transaction_id: string | null
      po_id: string
      voided_at: string | null
    }>
    const poIds = [...new Set(payRows.map((p) => p.po_id).filter(Boolean))]
    if (poIds.length === 0) {
      setPoByTxId({})
      return
    }

    const { data: posData, error: poErr } = await supabase
      .from('finance_purchase_orders')
      .select('id, number')
      .eq('workspace_id', workspaceId)
      .in('id', poIds)

    if (poErr || !posData) {
      setPoByTxId({})
      return
    }

    setPoByTxId(
      buildPoByTxIdMap(
        posData as Array<{ id: string; number: string }>,
        payRows,
      ),
    )
  }, [user, demo, workspaceId, enabled])

  useEffect(() => {
    void load()
    if (demo && workspaceId && enabled) {
      return subscribeDemo(() => {
        const d = getDemoProcurement(workspaceId)
        setPoByTxId(buildPoByTxIdMap(d.pos, d.vendorPayments))
      })
    }
  }, [load, demo, workspaceId, enabled])

  return { poByTxId, reload: load }
}
