import type {
  GoodsReceipt,
  GoodsReceiptInput,
  ProcurementBudget,
  ProcurementStage,
  ProcItem,
  PurchaseOrder,
  PurchaseRequest,
  Quote,
  QuoteDraftRow,
  QuoteInput,
  StockMovement,
  StockOutInput,
  StockOutReason,
  Vendor,
  VendorInvoice,
  VendorPayment,
  VendorPrice,
  Currency,
} from '@/types'
import {
  DEFAULT_COUNTRY,
  buildPriceFields,
  currencyOf,
  isForeign,
  originalPrice,
  roundMoney,
  toIDR,
  type PriceFields,
} from './currency'

/** Pembulatan nilai baris (qty x harga satuan) ke rupiah bulat agar sama dengan SQL round(..., 0). */
export function calcLineAmount(qty: number, unitPrice: number): number {
  return roundMoney((Number(qty) || 0) * Math.round(Number(unitPrice) || 0), 'IDR')
}

/** Aturan 6.4: Ongkir hanya dihitung sekali per PO; total = bulat(qty * harga) + ongkir. */
export function calcQuoteTotal(
  qty: number,
  unitPrice: number,
  shipping: number,
): number {
  return calcLineAmount(qty, unitPrice) + Math.max(0, Math.round(Number(shipping) || 0))
}

export interface OrderTotal {
  currency: Currency
  /** Barang, ongkir, dan total dalam mata uang asli. */
  goods: number
  shipping: number
  total: number
  totalIDR: number
}

/**
 * SATU-SATUNYA rumus total penawaran/PO/tagihan, sama dengan finance_calc_total_idr di Migrasi 10.
 * Mata uang asing: total dihitung dalam mata uang asli, baru dikali kurs dan dibulatkan sekali.
 * Jangan menghitung ulang dari unit_price rupiah karena sudah dibulatkan per satuan.
 */
export function calcOrderTotal(qty: number, row: PriceFields): OrderTotal {
  const { currency, unitPrice, shipping } = originalPrice(row)
  if (currency === 'IDR') {
    const total = calcQuoteTotal(qty, unitPrice, shipping)
    const goods = calcLineAmount(qty, unitPrice)
    return { currency, goods, shipping: total - goods, total, totalIDR: total }
  }
  const goods = roundMoney((Number(qty) || 0) * unitPrice, currency)
  const total = roundMoney(goods + shipping, currency)
  return { currency, goods, shipping, total, totalIDR: toIDR(total, Number(row.fx_rate) || 0) }
}

/** Total tagihan: rupiah pada kurs PO dan nilai mata uang asli. */
type InvoiceTotals = Pick<VendorInvoice, 'total_amount' | 'total_fx'>

/** Rupiah yang keluar: tagihan rupiah apa adanya, tagihan asing dikali kurs saat bayar. */
export function calcPaymentAmount(
  po: Pick<PurchaseOrder, 'currency'>,
  inv: InvoiceTotals,
  payRate?: number | null,
): number {
  if (!isForeign(po)) return Math.round(Number(inv.total_amount) || 0)
  const rate = Number(payRate) || 0
  if (rate <= 0) throw new Error(`Kurs ${po.currency} saat bayar wajib diisi.`)
  return toIDR(Number(inv.total_fx) || 0, rate)
}

/** Selisih kurs = rupiah keluar - total tagihan pada kurs PO. Positif = rugi, negatif = untung. */
export function calcFxDiff(
  po: Pick<PurchaseOrder, 'currency'>,
  inv: InvoiceTotals,
  paidIDR: number,
): number {
  return isForeign(po) ? Math.round(paidIDR - Number(inv.total_amount)) : 0
}

/** Selisih total terhadap harga acuan (total penawaran - (qty * harga acuan)). Negatif berarti lebih murah/hemat. */
export function calcRefDiff(qty: number, row: PriceFields, refPrice: number): number {
  return calcOrderTotal(qty, row).totalIDR - calcLineAmount(qty, refPrice)
}

/** Aturan 6.4: Angka hemat vs acuan memasukkan ongkir sekali per PO. */
export function calcSavingsVsRef(qty: number, row: PriceFields, refPrice: number): number {
  return calcLineAmount(qty, refPrice) - calcOrderTotal(qty, row).totalIDR
}

function roundQty2(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

/**
 * Mengurai qty non-negatif (menerima 0 dan desimal maks 2 angka dengan "." atau ",").
 * Menolak huruf, negatif, atau lebih dari 2 desimal.
 */
export function parseNonNegativeQtyInput(raw: string): {
  valid: boolean
  value: number
  error: string | null
} {
  const s = raw.trim()
  if (!s) return { valid: true, value: 0, error: null }
  if (!/^\d+([.,]\d{1,2})?$/.test(s)) {
    if (/^\d[\d.,]*$/.test(s)) {
      return {
        valid: false,
        value: 0,
        error: 'Jumlah maksimal 2 desimal; tulis tanpa pemisah ribuan.',
      }
    }
    return { valid: false, value: 0, error: 'Jumlah harus berupa angka.' }
  }
  const n = Number(s.replace(',', '.'))
  if (!Number.isFinite(n) || n < 0) {
    return { valid: false, value: 0, error: 'Jumlah tidak boleh negatif.' }
  }
  return { valid: true, value: roundQty2(n), error: null }
}

export function getPoActiveGrns(
  poId: string,
  grns: GoodsReceipt[],
): GoodsReceipt[] {
  return grns.filter((g) => g.po_id === poId && !g.voided_at)
}

export function getPoReceivedQty(poId: string, grns: GoodsReceipt[]): number {
  return roundQty2(
    getPoActiveGrns(poId, grns).reduce(
      (sum, g) => sum + (Number(g.qty_received) || 0),
      0,
    ),
  )
}

export function getPoRejectedQty(poId: string, grns: GoodsReceipt[]): number {
  return roundQty2(
    getPoActiveGrns(poId, grns).reduce(
      (sum, g) => sum + (Number(g.qty_rejected) || 0),
      0,
    ),
  )
}

export function isPoReceiveDone(
  po: Pick<PurchaseOrder, 'id' | 'qty_ordered' | 'closed_short'>,
  grns: GoodsReceipt[],
): boolean {
  return (
    Boolean(po.closed_short) ||
    getPoReceivedQty(po.id, grns) >= Number(po.qty_ordered)
  )
}

export function validateGrnInput(
  po: Pick<
    PurchaseOrder,
    'id' | 'qty_ordered' | 'unit' | 'closed_short' | 'voided_at'
  >,
  grns: GoodsReceipt[],
  payments: VendorPayment[],
  input: GoodsReceiptInput,
): { valid: boolean; error: string | null; remaining: number } {
  const already = getPoReceivedQty(po.id, grns)
  const remaining = Math.max(0, roundQty2(Number(po.qty_ordered) - already))
  if (po.voided_at) {
    return { valid: false, error: 'Pesanan sudah dibatalkan.', remaining }
  }
  if (po.closed_short) {
    return { valid: false, error: 'Sisa pesanan ini sudah ditutup.', remaining }
  }
  if (payments.some((p) => p.po_id === po.id && !p.voided_at)) {
    return { valid: false, error: 'Pesanan sudah dibayar.', remaining }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test((input.date || '').trim())) {
    return { valid: false, error: 'Tanggal terima wajib diisi.', remaining }
  }
  const recv = roundQty2(input.qty_received)
  const rej = roundQty2(input.qty_rejected)
  if (!Number.isFinite(recv) || !Number.isFinite(rej) || recv < 0 || rej < 0) {
    return { valid: false, error: 'Jumlah tidak valid.', remaining }
  }
  if (recv === 0 && rej === 0) {
    return {
      valid: false,
      error: 'Isi jumlah diterima baik atau ditolak lebih dari 0.',
      remaining,
    }
  }
  if (remaining <= 0) {
    return {
      valid: false,
      error: 'Pesanan ini sudah diterima lengkap.',
      remaining: 0,
    }
  }
  if (recv > remaining) {
    return {
      valid: false,
      error: `Melebihi sisa pesanan (${remaining} ${po.unit}).`,
      remaining,
    }
  }
  return { valid: true, error: null, remaining }
}

export function canVoidGrn(
  po: Pick<PurchaseOrder, 'id' | 'closed_short'>,
  payments: VendorPayment[],
): { allowed: boolean; error: string | null } {
  if (po.closed_short) {
    return {
      allowed: false,
      error: 'Penerimaan tidak dapat dibatalkan setelah sisa PO ditutup.',
    }
  }
  if (payments.some((p) => p.po_id === po.id && !p.voided_at)) {
    return {
      allowed: false,
      error: 'Penerimaan tidak dapat dibatalkan setelah PO dibayar.',
    }
  }
  return { allowed: true, error: null }
}

export function canClosePoShort(
  po: Pick<PurchaseOrder, 'id' | 'qty_ordered' | 'closed_short' | 'voided_at'>,
  grns: GoodsReceipt[],
): {
  allowed: boolean
  error: string | null
  received: number
  remaining: number
} {
  const received = getPoReceivedQty(po.id, grns)
  const remaining = Math.max(0, roundQty2(Number(po.qty_ordered) - received))
  if (po.voided_at) {
    return {
      allowed: false,
      error: 'Pesanan sudah dibatalkan.',
      received,
      remaining,
    }
  }
  if (po.closed_short) {
    return {
      allowed: false,
      error: 'Sisa pesanan ini sudah ditutup.',
      received,
      remaining,
    }
  }
  if (received <= 0) {
    return {
      allowed: false,
      error: 'Belum ada barang yang diterima pada pesanan ini.',
      received,
      remaining,
    }
  }
  if (remaining <= 0) {
    return {
      allowed: false,
      error: 'Pesanan sudah diterima lengkap.',
      received,
      remaining,
    }
  }
  return { allowed: true, error: null, received, remaining }
}

export interface VendorInvoiceMatchSummary {
  matchStatus: StageStatus
  matchOk: boolean
  /** diff dan expectedTotal dalam mata uang PO; payableAmount rupiah pada kurs PO. */
  diff: number
  expectedTotal: number
  payableAmount: number
}

/**
 * Aturan 6.7:
 * Cocok = jumlah ditagih sama dengan diterima dan total = diterima * harga PO + ongkir PO.
 * Dibandingkan dalam mata uang PO, jadi perubahan kurs bukan selisih.
 * Bila tidak cocok: "Bermasalah", pilih minta revisi (`revision_requested`) atau setujui selisih (`approved_variance`).
 */
export function evaluateVendorInvoiceMatch(
  po: PriceFields,
  grnQty: number,
  inv:
    | Pick<VendorInvoice, 'qty_billed' | 'total_amount' | 'total_fx' | 'resolution'>
    | null,
): VendorInvoiceMatchSummary {
  const { currency, total: expectedTotal } = calcOrderTotal(grnQty, po)
  if (!inv) {
    return {
      matchStatus: 'Perlu tindakan',
      matchOk: false,
      diff: 0,
      expectedTotal,
      payableAmount: 0,
    }
  }
  const billedIDR = Math.round(Number(inv.total_amount) || 0)
  const billedTotal = isForeign(po) ? Number(inv.total_fx) || 0 : billedIDR
  const diff = roundMoney(billedTotal - expectedTotal, currency)
  const qtyMatches =
    Math.round((Number(inv.qty_billed) || 0) * 100) === Math.round(grnQty * 100)
  const matchOk =
    inv.resolution !== 'revision_requested' &&
    ((qtyMatches && diff === 0) || inv.resolution === 'approved_variance')
  return {
    matchStatus: matchOk ? 'Selesai' : 'Bermasalah',
    matchOk,
    diff,
    expectedTotal,
    payableAmount: matchOk ? billedIDR : 0,
  }
}

export function canRecordVendorInvoice(
  po: Pick<PurchaseOrder, 'id' | 'qty_ordered' | 'closed_short' | 'voided_at'>,
  grns: GoodsReceipt[],
  existingInv: Pick<VendorInvoice, 'resolution'> | null,
  activePayment: VendorPayment | null,
): { allowed: boolean; error: string | null } {
  if (po.voided_at) {
    return { allowed: false, error: 'Pesanan sudah dibatalkan.' }
  }
  if (activePayment) {
    return { allowed: false, error: 'Tagihan terkunci karena PO sudah dibayar.' }
  }
  const received = getPoReceivedQty(po.id, grns)
  if (received <= 0) {
    return { allowed: false, error: 'Catat penerimaan barang terlebih dahulu.' }
  }
  const done = isPoReceiveDone(po, grns)
  if (existingInv) {
    if (existingInv.resolution === 'revision_requested') {
      return { allowed: true, error: null }
    }
    return {
      allowed: false,
      error: 'Tagihan sudah dicatat. Tinjau selisih pada detail pengadaan.',
    }
  }
  if (!done) {
    return {
      allowed: false,
      error:
        'Terima sisa pesanan atau tutup sisa PO sebelum mencatat tagihan.',
    }
  }
  return { allowed: true, error: null }
}

export interface ProcurementCaseSummary {
  pr: PurchaseRequest
  quotes: Quote[]
  chosenQuote: Quote | null
  activePo: PurchaseOrder | null
  isQuoteLocked: boolean
  grns: GoodsReceipt[]
  allGrns: GoodsReceipt[]
  grnQty: number
  grnRejectedQty: number
  isReceiveDone: boolean
  vendorInvoice: VendorInvoice | null
  vendorPayment: VendorPayment | null
  allPayments: VendorPayment[]
  matchStatus: StageStatus
  matchOk: boolean
  invoiceDiff: number
  expectedInvoiceTotal: number
  payableAmount: number
}

export function getProcurementCase(
  pr: PurchaseRequest,
  quotes: Quote[],
  pos: PurchaseOrder[],
  grns: GoodsReceipt[] = [],
  vendorInvoices: VendorInvoice[] = [],
  vendorPayments: VendorPayment[] = [],
): ProcurementCaseSummary {
  const activeQuotes = quotes.filter((q) => q.pr_id === pr.id && q.is_active)
  const chosenQuote = activeQuotes.find((q) => q.is_chosen) ?? null
  const activePo = pos.find((p) => p.pr_id === pr.id && !p.voided_at) ?? null
  const poAllGrns = activePo
    ? grns.filter((g) => g.po_id === activePo.id)
    : []
  const activeGrns = poAllGrns.filter((g) => !g.voided_at)
  const grnQty = activePo ? getPoReceivedQty(activePo.id, grns) : 0
  const grnRejectedQty = activePo ? getPoRejectedQty(activePo.id, grns) : 0
  const isReceiveDone = activePo ? isPoReceiveDone(activePo, grns) : false
  const vendorInvoice = activePo
    ? (vendorInvoices.find((v) => v.po_id === activePo.id && !v.voided_at) ??
      null)
    : null
  const allPayments = activePo
    ? vendorPayments.filter((p) => p.po_id === activePo.id)
    : []
  const vendorPayment = allPayments.find((p) => !p.voided_at) ?? null
  const match = activePo
    ? evaluateVendorInvoiceMatch(activePo, grnQty, vendorInvoice)
    : {
        matchStatus: 'Perlu tindakan' as StageStatus,
        matchOk: false,
        diff: 0,
        expectedTotal: 0,
        payableAmount: 0,
      }

  return {
    pr,
    quotes: activeQuotes,
    chosenQuote,
    activePo,
    isQuoteLocked: Boolean(activePo),
    grns: activeGrns,
    allGrns: poAllGrns,
    grnQty,
    grnRejectedQty,
    isReceiveDone,
    vendorInvoice,
    vendorPayment,
    allPayments,
    matchStatus: match.matchStatus,
    matchOk: match.matchOk,
    invoiceDiff: match.diff,
    expectedInvoiceTotal: match.expectedTotal,
    payableAmount: match.payableAmount,
  }
}

export function hasChosenQuoteChanged(
  prevChosen: ({ vendor_id: string } & PriceFields) | null | undefined,
  nextChosen: ({ vendor_id: string } & PriceFields) | null | undefined,
): boolean {
  if (!prevChosen && !nextChosen) return false
  if (!prevChosen || !nextChosen) return true
  // Kurs ikut dibandingkan: kurs lain berarti total rupiah yang disetujui juga lain.
  const keyOf = (q: { vendor_id: string } & PriceFields) => {
    const o = originalPrice(q)
    return [
      q.vendor_id,
      o.currency,
      roundMoney(o.unitPrice, o.currency),
      Math.max(0, roundMoney(o.shipping, o.currency)),
      isForeign(q) ? Number(q.fx_rate) : 1,
    ].join('|')
  }
  return keyOf(prevChosen) !== keyOf(nextChosen)
}

/**
 * Aturan 6.3: Pembanding harga mengambil murni dari daftar harga vendor.
 * Vendor tanpa harga untuk barang PR dibiarkan kosong (`unit_price: null`).
 */
export function buildQuoteComparisonRows(
  pr: PurchaseRequest,
  vendors: Vendor[],
  vendorPrices: VendorPrice[],
  existingQuotes: Quote[],
): QuoteDraftRow[] {
  const activeVendors = vendors.filter((v) => !v.archived_at)
  const activeSaved = existingQuotes.filter((q) => q.pr_id === pr.id && q.is_active)

  const rows: QuoteDraftRow[] = activeVendors.map((v) => {
    // Harga lama dalam mata uang lain tidak dipakai setelah mata uang vendor diganti.
    const currency = currencyOf(v)
    const vp = vendorPrices.find(
      (p) =>
        p.vendor_id === v.id &&
        p.item_id === pr.item_id &&
        currencyOf(p) === currency,
    )
    const saved = activeSaved.find(
      (q) => q.vendor_id === v.id && currencyOf(q) === currency,
    )
    const source = saved ?? vp
    const unitPrice = saved
      ? Number(saved.unit_price)
      : vp
        ? Number(vp.unit_price)
        : null
    const shipping = saved
      ? Number(saved.shipping)
      : vp
        ? Number(vp.shipping)
        : 0
    const leadDays = saved
      ? Number(saved.lead_days)
      : vp
        ? Number(vp.lead_days)
        : null
    return {
      vendor_id: v.id,
      vendor_name: v.name,
      payment_term: saved?.payment_term || v.payment_term,
      unit_price: unitPrice,
      shipping,
      lead_days: leadDays,
      source_date: saved?.source_date ?? vp?.effective_date ?? null,
      orig_price: vp ? originalPrice(vp).unitPrice : null,
      is_modified: Boolean(saved?.is_modified),
      is_chosen: Boolean(saved?.is_chosen),
      currency,
      fx_rate: source?.fx_rate ?? null,
      unit_price_fx: source?.unit_price_fx ?? null,
      shipping_fx: source?.shipping_fx ?? null,
    }
  })

  if (!rows.some((r) => r.is_chosen)) {
    const priced = rows
      .filter((r) => r.unit_price != null && r.unit_price > 0)
      .sort(
        (a, b) =>
          draftTotalIDR(pr.qty, a) - draftTotalIDR(pr.qty, b),
      )
    if (priced[0]) priced[0].is_chosen = true
  }

  return rows
}

type DraftPrice = Pick<
  QuoteDraftRow,
  'unit_price' | 'shipping' | 'currency' | 'fx_rate' | 'unit_price_fx' | 'shipping_fx'
>

function draftTotalIDR(qty: number, row: DraftPrice): number {
  return calcOrderTotal(qty, { ...row, unit_price: Number(row.unit_price) }).totalIDR
}

export interface QuoteRowMetrics {
  hasPrice: boolean
  total: number | null
  original: OriginalAmount | null
  diffRef: number | null
  isCheapest: boolean
}

export function getMinQuoteTotal(
  qty: number,
  rows: DraftPrice[],
): number | null {
  const totals = rows
    .filter((r) => r.unit_price != null && Number(r.unit_price) > 0)
    .map((r) => draftTotalIDR(qty, r))
  return totals.length > 0 ? Math.min(...totals) : null
}

export function evaluateQuoteRow(
  qty: number,
  refPrice: number,
  minTotal: number | null,
  row: DraftPrice,
): QuoteRowMetrics {
  const hasPrice = row.unit_price != null && Number(row.unit_price) > 0
  if (!hasPrice) {
    return { hasPrice: false, total: null, original: null, diffRef: null, isCheapest: false }
  }
  const total = draftTotalIDR(qty, row)
  const price = { ...row, unit_price: Number(row.unit_price) }
  const diffRef = calcRefDiff(qty, price, refPrice)
  const isCheapest = minTotal !== null && total === minTotal
  return { hasPrice: true, total, original: getOriginalTotal(qty, price), diffRef, isCheapest }
}

function buildDraftPrice(r: DraftPrice): Required<PriceFields> {
  const o = originalPrice({ ...r, unit_price: Number(r.unit_price) })
  return buildPriceFields(o.currency, o.unitPrice, o.shipping, r.fx_rate)
}

export interface QuoteValidationResult {
  valid: boolean
  error: string | null
  minTotal: number | null
  chosenTotal: number | null
  needsReason: boolean
  payload: QuoteInput[]
}

/**
 * Aturan 6.3 & 6.4:
 * - Menolak jika penawaran terkunci setelah PO aktif terbit.
 * - Minimal 1 vendor berharga > 0; pilih tepat 1 vendor yang punya harga.
 * - Jika total pilihan > total termurah (termasuk ongkir), wajib alasan non-termurah.
 */
export function validateQuoteSelection(
  qty: number,
  rows: QuoteDraftRow[],
  reasonNonCheapest: string,
  isLocked: boolean,
): QuoteValidationResult {
  if (isLocked) {
    return {
      valid: false,
      error: 'Penawaran terkunci karena PO sudah terbit.',
      minTotal: null,
      chosenTotal: null,
      needsReason: false,
      payload: [],
    }
  }

  const noRate = rows.find(
    (r) => isForeign(r) && Number(r.unit_price_fx) > 0 && !(Number(r.fx_rate) > 0),
  )
  if (noRate) {
    return {
      valid: false,
      error: `${noRate.vendor_name}: kurs ${noRate.currency} ke rupiah wajib diisi.`,
      minTotal: null,
      chosenTotal: null,
      needsReason: false,
      payload: [],
    }
  }

  const priced = rows.filter((r) => r.unit_price != null && Number(r.unit_price) > 0)
  if (priced.length === 0) {
    return {
      valid: false,
      error: 'Minimal satu vendor harus punya harga penawaran.',
      minTotal: null,
      chosenTotal: null,
      needsReason: false,
      payload: [],
    }
  }

  const chosen = priced.find((r) => r.is_chosen)
  if (!chosen || chosen.unit_price == null || chosen.unit_price <= 0) {
    return {
      valid: false,
      error: 'Pilih satu vendor yang memiliki harga penawaran.',
      minTotal: null,
      chosenTotal: null,
      needsReason: false,
      payload: [],
    }
  }

  const minTotal = getMinQuoteTotal(qty, priced)!
  const chosenTotal = draftTotalIDR(qty, chosen)
  const needsReason = chosenTotal > minTotal
  if (needsReason && !reasonNonCheapest.trim()) {
    return {
      valid: false,
      error: 'Alasan wajib diisi untuk pilihan bukan termurah.',
      minTotal,
      chosenTotal,
      needsReason: true,
      payload: [],
    }
  }

  const payload: QuoteInput[] = priced.map((r) => ({
    vendor_id: r.vendor_id,
    ...buildDraftPrice(r),
    lead_days: Math.max(1, Math.round(Number(r.lead_days) || 2)),
    payment_term: r.payment_term,
    source_date: r.source_date,
    is_modified: r.is_modified,
    is_chosen: r.vendor_id === chosen.vendor_id,
  }))

  return {
    valid: true,
    error: null,
    minTotal,
    chosenTotal,
    needsReason,
    payload,
  }
}

export type StageStatus = 'Perlu tindakan' | 'Menunggu' | 'Selesai' | 'Bermasalah'
export type StageActionKind =
  | 'rfq'
  | 'case'
  | 'create-po'
  | 'print-po'
  | 'create-grn'
  | 'close-po'
  | 'create-vinv'
  | 'pay'

/** Nilai mata uang asli untuk ditampilkan di bawah rupiah; null untuk rupiah. */
export interface OriginalAmount {
  currency: Currency
  value: number
}

function toOriginal(currency: Currency, value: number): OriginalAmount | null {
  return currency === 'IDR' ? null : { currency, value }
}

export function getOriginalTotal(qty: number, row: PriceFields): OriginalAmount | null {
  const { currency, total } = calcOrderTotal(qty, row)
  return toOriginal(currency, total)
}

/** "Taizhou, Tiongkok"; negara hanya ditulis untuk vendor luar negeri. */
export function formatVendorPlace(v: Pick<Vendor, 'city' | 'country'> | undefined): string {
  const country = v?.country && v.country !== DEFAULT_COUNTRY ? v.country : null
  return [v?.city, country].filter(Boolean).join(', ')
}

export interface Stage1Row {
  key: string
  prId: string
  number: string
  date: string
  itemName: string
  qtyLabel: string
  requester: string
  status: StageStatus
  actionLabel: string
  actionKind: StageActionKind
  voided?: boolean
}

export interface Stage2Row {
  key: string
  prId: string
  number: string
  itemName: string
  vendorCount: number
  chosenVendor: string
  total: number
  original: OriginalAmount | null
  status: StageStatus
  actionLabel: string
  actionKind: StageActionKind
  voided?: boolean
}

export interface Stage3Row {
  key: string
  prId: string
  poId: string | null
  number: string
  vendorName: string
  itemName: string
  qtyLabel: string
  total: number
  original: OriginalAmount | null
  status: StageStatus
  actionLabel: string
  actionKind: StageActionKind
  voided?: boolean
}

export interface Stage4Row {
  key: string
  prId: string
  poId: string
  number: string
  poNumber: string
  orderedLabel: string
  receivedLabel: string
  rejectedLabel: string
  status: StageStatus
  actionLabel: string
  actionKind: StageActionKind
  canClose: boolean
  voided?: boolean
}

export interface Stage5Row {
  key: string
  prId: string
  poId: string
  number: string
  poNumber: string
  receivedLabel: string
  /** billedAmount dan diff dalam mata uang PO. */
  currency: Currency
  billedAmount: number | null
  diff: number
  status: StageStatus
  actionLabel: string
  actionKind: StageActionKind
  voided?: boolean
}

export interface Stage6Row {
  key: string
  prId: string
  poId: string
  number: string
  vendorName: string
  amount: number
  original: OriginalAmount | null
  date: string
  status: StageStatus
  actionLabel: string
  actionKind: StageActionKind
  voided?: boolean
}

export type StageRow =
  | Stage1Row
  | Stage2Row
  | Stage3Row
  | Stage4Row
  | Stage5Row
  | Stage6Row

/**
 * Aturan 6.2: "Perlu tindakan" = ada tindakan yang benar-benar belum selesai di tab ini.
 * Cetak PO pada PO terbit dan dokumen dibatalkan bukan tugas tertunda (`needsAction === false`).
 */
export function needsAction(
  row: Pick<StageRow, 'status' | 'actionKind' | 'voided'>,
): boolean {
  return !row.voided && row.status !== 'Selesai' && row.actionKind !== 'print-po'
}

export interface ProcurementStages {
  1: Stage1Row[]
  2: Stage2Row[]
  3: Stage3Row[]
  4: Stage4Row[]
  5: Stage5Row[]
  6: Stage6Row[]
}

/**
 * Aturan 6.2 (Fase 4 = 6 tahap aktif: Permintaan, Penawaran, Pesanan, Penerimaan, Tagihan, Pembayaran).
 * Satu dokumen hanya berstatus Perlu tindakan di tepat satu tab.
 */
export function buildStageRows(
  prs: PurchaseRequest[],
  quotes: Quote[],
  pos: PurchaseOrder[],
  _items?: ProcItem[],
  grns: GoodsReceipt[] = [],
  vendorInvoices: VendorInvoice[] = [],
  vendorPayments: VendorPayment[] = [],
): ProcurementStages {
  const t1: Stage1Row[] = prs.map((pr) => {
    const info = getProcurementCase(pr, quotes, pos, grns, vendorInvoices, vendorPayments)
    const hasQuotes = info.quotes.length > 0
    const status: StageStatus = pr.voided_at
      ? 'Bermasalah'
      : hasQuotes
        ? 'Selesai'
        : 'Perlu tindakan'
    return {
      key: pr.id,
      prId: pr.id,
      number: pr.number,
      date: pr.date,
      itemName: pr.item_name,
      qtyLabel: `${pr.qty} ${pr.unit}`,
      requester: pr.requester,
      status,
      actionLabel: pr.voided_at ? 'Lihat' : hasQuotes ? 'Lihat' : 'Cari penawaran',
      actionKind: pr.voided_at ? 'case' : hasQuotes ? 'case' : 'rfq',
      voided: Boolean(pr.voided_at),
    }
  })

  const t2: Stage2Row[] = prs
    .filter((pr) => !pr.voided_at)
    .map((pr): Stage2Row | null => {
      const info = getProcurementCase(pr, quotes, pos, grns, vendorInvoices, vendorPayments)
      if (info.quotes.length === 0) return null
      const chosen = info.chosenQuote
      const sum = chosen ? calcOrderTotal(pr.qty, chosen) : null
      const status: StageStatus =
        pr.approval_status === 'rejected'
          ? 'Bermasalah'
          : !chosen
            ? 'Perlu tindakan'
            : pr.approval_status === 'pending'
              ? 'Menunggu'
              : 'Selesai'
      const actionLabel = !chosen
        ? 'Pilih vendor'
        : pr.approval_status === 'pending'
          ? 'Setujui / Tolak'
          : 'Lihat'
      const actionKind: StageActionKind = !chosen ? 'rfq' : 'case'
      return {
        key: `rfq-${pr.id}`,
        prId: pr.id,
        number: pr.number,
        itemName: pr.item_name,
        vendorCount: info.quotes.length,
        chosenVendor: chosen ? chosen.vendor_name : '—',
        total: sum?.totalIDR ?? 0,
        original: sum && toOriginal(sum.currency, sum.total),
        status,
        actionLabel,
        actionKind,
      }
    })
    .filter((x): x is Stage2Row => Boolean(x))

  const readyForPo = prs.filter(
    (pr) =>
      !pr.voided_at &&
      pr.approval_status === 'approved' &&
      !pos.some((po) => po.pr_id === pr.id && !po.voided_at),
  )

  const t3Pending: Stage3Row[] = readyForPo.map((pr) => {
    const info = getProcurementCase(pr, quotes, pos, grns, vendorInvoices, vendorPayments)
    const sum = info.chosenQuote ? calcOrderTotal(pr.qty, info.chosenQuote) : null
    return {
      key: `pending-${pr.id}`,
      prId: pr.id,
      poId: null,
      number: `(${pr.number})`,
      vendorName: info.chosenQuote?.vendor_name ?? '—',
      itemName: pr.item_name,
      qtyLabel: `${pr.qty} ${pr.unit}`,
      total: sum?.totalIDR ?? 0,
      original: sum && toOriginal(sum.currency, sum.total),
      status: 'Perlu tindakan',
      actionLabel: 'Terbitkan PO',
      actionKind: 'create-po',
    }
  })

  const t3Pos: Stage3Row[] = pos.map((po) => {
    const rcv = getPoReceivedQty(po.id, grns)
    const done = isPoReceiveDone(po, grns)
    const status: StageStatus = po.voided_at
      ? 'Bermasalah'
      : done
        ? 'Selesai'
        : 'Menunggu'
    return {
      key: po.id,
      prId: po.pr_id,
      poId: po.id,
      number: po.number,
      vendorName: po.vendor_name,
      itemName: po.item_name,
      qtyLabel: po.voided_at
        ? `${po.qty_ordered} ${po.unit}`
        : `${rcv}/${po.qty_ordered} ${po.unit}`,
      total: Number(po.total_amount),
      original: toOriginal(currencyOf(po), Number(po.total_fx) || 0),
      status,
      actionLabel: po.voided_at ? 'Lihat' : 'Cetak PO',
      actionKind: po.voided_at ? 'case' : 'print-po',
      voided: Boolean(po.voided_at),
    }
  })

  // Tab 4: Penerimaan (GRN)
  const t4: Stage4Row[] = []
  for (const po of pos) {
    if (po.voided_at) continue
    const totRcv = getPoReceivedQty(po.id, grns)
    const totRej = getPoRejectedQty(po.id, grns)
    const activeGrns = getPoActiveGrns(po.id, grns)
    const paid = vendorPayments.some((p) => p.po_id === po.id && !p.voided_at)
    if (!isPoReceiveDone(po, grns)) {
      t4.push({
        key: `open-${po.id}`,
        prId: po.pr_id,
        poId: po.id,
        number: activeGrns.length ? `${activeGrns[0].number} (sisa)` : 'Belum dicatat',
        poNumber: po.number,
        orderedLabel: `${po.qty_ordered} ${po.unit}`,
        receivedLabel: `${totRcv} ${po.unit}`,
        rejectedLabel: `${totRej} ${po.unit}`,
        status: 'Perlu tindakan',
        actionLabel: paid ? 'Tutup sisa' : 'Catat terima',
        actionKind: paid ? 'close-po' : 'create-grn',
        canClose: !paid && totRcv > 0,
      })
    } else {
      for (const g of activeGrns) {
        t4.push({
          key: g.id,
          prId: po.pr_id,
          poId: po.id,
          number: g.number,
          poNumber: po.number,
          orderedLabel: `${po.qty_ordered} ${po.unit}`,
          receivedLabel: `${g.qty_received} ${po.unit}`,
          rejectedLabel: `${g.qty_rejected} ${po.unit}`,
          status: 'Selesai',
          actionLabel: 'Detail',
          actionKind: 'case',
          canClose: false,
        })
      }
    }
  }

  // Tab 5: Tagihan
  const t5: Stage5Row[] = pos
    .filter((po) => {
      if (po.voided_at) return false
      const rcv = getPoReceivedQty(po.id, grns)
      const hasInv = vendorInvoices.some((v) => v.po_id === po.id && !v.voided_at)
      return rcv > 0 && (isPoReceiveDone(po, grns) || hasInv)
    })
    .map((po) => {
      const rcv = getPoReceivedQty(po.id, grns)
      const inv =
        vendorInvoices.find((v) => v.po_id === po.id && !v.voided_at) ?? null
      if (!inv) {
        return {
          key: `inv-${po.id}`,
          prId: po.pr_id,
          poId: po.id,
          number: 'Belum dicatat',
          poNumber: po.number,
          receivedLabel: `${rcv} ${po.unit}`,
          currency: currencyOf(po),
          billedAmount: null,
          diff: 0,
          status: 'Perlu tindakan',
          actionLabel: 'Catat tagihan',
          actionKind: 'create-vinv',
        }
      }
      const match = evaluateVendorInvoiceMatch(po, rcv, inv)
      return {
        key: inv.id,
        prId: po.pr_id,
        poId: po.id,
        number: inv.invoice_number,
        poNumber: po.number,
        receivedLabel: `${rcv} ${po.unit}`,
        currency: currencyOf(po),
        billedAmount: isForeign(po) ? Number(inv.total_fx) || 0 : Number(inv.total_amount),
        diff: match.diff,
        status: match.matchStatus,
        actionLabel: match.matchOk ? 'Detail' : 'Tinjau selisih',
        actionKind: 'case',
      }
    })

  // Tab 6: Pembayaran
  const readyToPay: Stage6Row[] = pos
    .filter((po) => !po.voided_at)
    .map((po) => {
      const rcv = getPoReceivedQty(po.id, grns)
      const inv =
        vendorInvoices.find((v) => v.po_id === po.id && !v.voided_at) ?? null
      const pay =
        vendorPayments.find((p) => p.po_id === po.id && !p.voided_at) ?? null
      const match = evaluateVendorInvoiceMatch(po, rcv, inv)
      return { po, inv, pay, match }
    })
    .filter(
      (x): x is { po: PurchaseOrder; inv: VendorInvoice; pay: null; match: VendorInvoiceMatchSummary } =>
        Boolean(x.inv && x.match.matchOk && !x.pay),
    )
    .map(({ po, inv, match }) => ({
      key: `pay-${po.id}`,
      prId: po.pr_id,
      poId: po.id,
      number: 'Siap dibayar',
      vendorName: po.vendor_name,
      amount: match.payableAmount,
      original: toOriginal(currencyOf(po), Number(inv.total_fx) || 0),
      date: inv.date,
      status: 'Perlu tindakan',
      actionLabel: 'Bayar',
      actionKind: 'pay',
    }))

  const paidRows: Stage6Row[] = vendorPayments.map((p) => {
    const po = pos.find((x) => x.id === p.po_id)
    const inv = vendorInvoices.find((v) => v.id === p.vendor_invoice_id)
    return {
      key: p.id,
      prId: po?.pr_id ?? '',
      poId: p.po_id,
      number: p.number,
      vendorName: po?.vendor_name ?? '—',
      amount: Number(p.amount),
      original: toOriginal(currencyOf(po), Number(inv?.total_fx) || 0),
      date: p.date,
      status: p.voided_at ? 'Bermasalah' : 'Selesai',
      actionLabel: 'Detail',
      actionKind: 'case',
      voided: Boolean(p.voided_at),
    }
  })

  return {
    1: t1,
    2: t2,
    3: [...t3Pending, ...t3Pos],
    4: t4,
    5: t5,
    6: [...readyToPay, ...paidRows],
  }
}

export function countTabNeedsAction(
  stages: ProcurementStages,
  tab: ProcurementStage,
): number {
  return (stages[tab] ?? []).filter(needsAction).length
}

export function nextDemoProcNumber(
  existingNumbers: string[],
  prefix: 'PR' | 'PO' | 'GRN' | 'PAY' | 'OUT' | 'OPN',
  dateISO: string,
): string {
  const yyyy = (dateISO || new Date().toISOString().slice(0, 10)).slice(0, 4)
  const fullPrefix = `${prefix}-${yyyy}-`
  let maxSeq = 0
  for (const num of existingNumbers) {
    if (!num.startsWith(fullPrefix)) continue
    const suffix = num.slice(fullPrefix.length)
    if (/^\d+$/.test(suffix)) {
      maxSeq = Math.max(maxSeq, Number(suffix))
    }
  }
  return `${fullPrefix}${String(maxSeq + 1).padStart(3, '0')}`
}

export const DEFAULT_PO_NUMBER_FORMAT = 'PO-{TAHUN}-{NOMOR}'

export const ROMAN_MONTHS = [
  'I',
  'II',
  'III',
  'IV',
  'V',
  'VI',
  'VII',
  'VIII',
  'IX',
  'X',
  'XI',
  'XII',
] as const

export interface PoFormatValidation {
  valid: boolean
  value: string
  error: string | null
}

/**
 * Validasi template format nomor PO per buku Bisnis.
 * Wajib berisi {NOMOR} dan {TAHUN}; mendukung tambahan {BULAN} dan {ROMAWI}.
 */
export function validatePoNumberFormat(raw: string): PoFormatValidation {
  const value = (raw ?? '').trim()
  if (!value) {
    return {
      valid: false,
      value: '',
      error: 'Format nomor PO wajib diisi.',
    }
  }
  if (!value.includes('{NOMOR}') || !value.includes('{TAHUN}')) {
    return {
      valid: false,
      value,
      error: 'Format nomor PO wajib berisi {NOMOR} dan {TAHUN}.',
    }
  }
  return { valid: true, value, error: null }
}

/**
 * Membentuk string nomor PO dari template format, nomor urut (>= 1), dan tanggal ISO.
 * Jika format kosong atau tidak valid, otomatis memakai default PO-{TAHUN}-{NOMOR}.
 */
export function formatPoNumber(
  format: string | null | undefined,
  seq: number,
  dateISO: string,
): string {
  const checked = validatePoNumberFormat(format ?? '')
  const template = checked.valid ? checked.value : DEFAULT_PO_NUMBER_FORMAT
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test((dateISO || '').trim())
    ? dateISO.trim()
    : new Date().toISOString().slice(0, 10)
  const yyyy = cleanDate.slice(0, 4)
  const parsedMonth = Number(cleanDate.slice(5, 7))
  const monthIdx =
    Number.isFinite(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12
      ? parsedMonth
      : 1
  const cleanSeq = Math.max(1, Math.floor(Number(seq) || 1))
  const nomor = cleanSeq < 1000 ? String(cleanSeq).padStart(3, '0') : String(cleanSeq)
  const bulan = String(monthIdx).padStart(2, '0')
  const romawi = ROMAN_MONTHS[monthIdx - 1]
  return template
    .replace(/\{NOMOR\}/g, nomor)
    .replace(/\{TAHUN\}/g, yyyy)
    .replace(/\{BULAN\}/g, bulan)
    .replace(/\{ROMAWI\}/g, romawi)
}

/**
 * Nomor PO berikutnya untuk tahun tanggal PO:
 * {NOMOR} mulai dari (jumlah PO pada tahun tersebut + 1), dan dinaikkan bila sudah terpakai.
 */
export function nextPoNumber(
  existingPos: Array<Pick<PurchaseOrder, 'number' | 'date'>>,
  dateISO: string,
  format?: string | null,
): string {
  const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test((dateISO || '').trim())
    ? dateISO.trim()
    : new Date().toISOString().slice(0, 10)
  const yyyy = cleanDate.slice(0, 4)
  const countInYear = existingPos.filter(
    (po) => (po.date || '').slice(0, 4) === yyyy,
  ).length
  const usedNumbers = new Set(existingPos.map((po) => po.number))
  let seq = countInYear + 1
  let candidate = formatPoNumber(format, seq, cleanDate)
  while (usedNumbers.has(candidate)) {
    seq += 1
    candidate = formatPoNumber(format, seq, cleanDate)
  }
  return candidate
}

// ---------- Fase 5: Ringkasan Pengadaan & Pagu Anggaran ----------

export interface VendorOnTimeStats {
  totalGrns: number
  onTimeGrns: number
  pct: number | null
}

export interface VendorSpendRow {
  vendorId: string
  name: string
  paidAmount: number
  committedAmount: number
  onTime: VendorOnTimeStats
}

export interface ProcurementBudgetRow {
  category: string
  budget: number
  paid: number
  committed: number
  used: number
  pctUsed: number
  overBudget: boolean
}

export interface ProcurementMetrics {
  budgetYear: number
  totalPaid: number
  totalGrns: number
  onTimeGrns: number
  onTimePct: number | null
  totalSavings: number
  /** Positif = rugi kurs, negatif = untung kurs (seluruh pembayaran aktif). */
  totalFxDiff: number
  openCommitment: number
  totalBudget: number
  vendorSpend: VendorSpendRow[]
  budgetRows: ProcurementBudgetRow[]
}

/**
 * Ketepatan kirim vendor: GRN aktif dengan tanggal <= target tiba PO (`eta_date`).
 */
export function calcVendorOnTime(
  vendorId: string,
  pos: PurchaseOrder[],
  grns: GoodsReceipt[],
): VendorOnTimeStats {
  const activePos = pos.filter((p) => p.vendor_id === vendorId && !p.voided_at)
  let totalGrns = 0
  let onTimeGrns = 0
  for (const po of activePos) {
    for (const g of getPoActiveGrns(po.id, grns)) {
      totalGrns += 1
      if (g.date <= po.eta_date) onTimeGrns += 1
    }
  }
  return {
    totalGrns,
    onTimeGrns,
    pct: totalGrns > 0 ? Math.round((onTimeGrns / totalGrns) * 100) : null,
  }
}

/**
 * Menghitung metrik Ringkasan Pengadaan:
 * - Sudah dibayar (total pembayaran aktif)
 * - Hemat vs acuan (selalu memasukkan ongkir sekali per PO; untuk PO dibayar memakai total tagihan pada kurs PO)
 * - Selisih kurs pembayaran, terpisah dari angka hemat
 * - Ketepatan kirim (GRN aktif <= ETA PO)
 * - Belanja & komitmen per vendor
 * - Pemakaian anggaran & komitmen terbuka per kategori barang
 */
export function calcProcurementMetrics(input: {
  vendors: Vendor[]
  items: ProcItem[]
  pos: PurchaseOrder[]
  grns: GoodsReceipt[]
  vendorInvoices: VendorInvoice[]
  vendorPayments: VendorPayment[]
  budgets: ProcurementBudget[]
  budgetYear?: number
}): ProcurementMetrics {
  const {
    vendors,
    items,
    pos,
    grns,
    vendorInvoices,
    vendorPayments,
    budgets,
    budgetYear,
  } = input
  const resolvedBudgetYear = Number.isInteger(budgetYear)
    ? (budgetYear as number)
    : new Date().getFullYear()
  const yearPrefix = `${resolvedBudgetYear}-`
  const activePos = pos.filter((p) => !p.voided_at)
  const activePays = vendorPayments.filter((p) => !p.voided_at)
  const activeInvs = vendorInvoices.filter((v) => !v.voided_at)
  const itemById = new Map(items.map((it) => [it.id, it]))

  const totalPaid = activePays.reduce(
    (s, p) => s + Math.round(Number(p.amount) || 0),
    0,
  )

  let totalGrns = 0
  let onTimeGrns = 0
  for (const po of activePos) {
    for (const g of getPoActiveGrns(po.id, grns)) {
      totalGrns += 1
      if (g.date <= po.eta_date) onTimeGrns += 1
    }
  }
  const onTimePct =
    totalGrns > 0 ? Math.round((onTimeGrns / totalGrns) * 100) : null

  let totalSavings = 0
  let totalFxDiff = 0
  for (const po of activePos) {
    const pay = activePays.find((p) => p.po_id === po.id)
    const inv = activeInvs.find((v) => v.po_id === po.id)
    if (pay && inv) totalFxDiff += calcFxDiff(po, inv, Number(pay.amount))
    const item = itemById.get(po.item_id)
    if (!item) continue
    if (pay && inv) {
      totalSavings +=
        calcLineAmount(inv.qty_billed, item.ref_price) -
        Math.round(Number(inv.total_amount) || 0)
    } else {
      const effQty = po.closed_short
        ? getPoReceivedQty(po.id, grns)
        : Number(po.qty_ordered)
      totalSavings += calcSavingsVsRef(effQty, po, item.ref_price)
    }
  }

  const poOpenAmount = (po: PurchaseOrder): number => {
    const effQty = po.closed_short
      ? getPoReceivedQty(po.id, grns)
      : Number(po.qty_ordered)
    return effQty > 0 ? calcOrderTotal(effQty, po).totalIDR : 0
  }

  const openCommitment = activePos.reduce((s, po) => {
    if (activePays.some((p) => p.po_id === po.id)) return s
    return s + poOpenAmount(po)
  }, 0)

  const vendorSpend: VendorSpendRow[] = vendors
    .filter((v) => !v.archived_at)
    .map((v) => {
      const paidAmount = activePays.reduce((s, p) => {
        const po = activePos.find((x) => x.id === p.po_id)
        return s + (po && po.vendor_id === v.id ? Math.round(Number(p.amount) || 0) : 0)
      }, 0)
      const committedAmount = activePos.reduce((s, po) => {
        if (po.vendor_id !== v.id) return s
        if (activePays.some((p) => p.po_id === po.id)) return s
        return s + poOpenAmount(po)
      }, 0)
      return {
        vendorId: v.id,
        name: v.name,
        paidAmount,
        committedAmount,
        onTime: calcVendorOnTime(v.id, activePos, grns),
      }
    })
    .sort((a, b) => {
      if (b.paidAmount !== a.paidAmount) return b.paidAmount - a.paidAmount
      if (b.committedAmount !== a.committedAmount) {
        return b.committedAmount - a.committedAmount
      }
      return a.name.localeCompare(b.name, 'id')
    })

  const budgetMap = new Map<string, number>()
  for (const b of budgets) {
    const name = b.category_name.trim()
    if (name) budgetMap.set(name, Math.max(0, Math.round(Number(b.budget_amount) || 0)))
  }

  const yearActivePos = activePos.filter((p) =>
    (p.date || '').startsWith(yearPrefix),
  )
  const yearPoById = new Map(yearActivePos.map((p) => [p.id, p]))

  const categoryOrder: string[] = []
  const seenCat = new Set<string>()
  const pushCat = (name: string | null | undefined) => {
    const clean = name?.trim()
    if (!clean || seenCat.has(clean)) return
    seenCat.add(clean)
    categoryOrder.push(clean)
  }
  for (const b of budgets) pushCat(b.category_name)
  for (const it of items) {
    if (!it.archived_at) pushCat(it.category_name)
  }
  for (const po of yearActivePos) {
    const it = itemById.get(po.item_id)
    if (it) pushCat(it.category_name)
  }

  const budgetRows: ProcurementBudgetRow[] = categoryOrder.map((category) => {
    const budget = budgetMap.get(category) ?? 0
    const paid = activePays.reduce((s, p) => {
      const po = yearPoById.get(p.po_id)
      const it = po ? itemById.get(po.item_id) : undefined
      return s + (it && it.category_name === category ? Math.round(Number(p.amount) || 0) : 0)
    }, 0)
    const committed = yearActivePos.reduce((s, po) => {
      if (activePays.some((p) => p.po_id === po.id)) return s
      const it = itemById.get(po.item_id)
      return s + (it && it.category_name === category ? poOpenAmount(po) : 0)
    }, 0)
    const used = paid + committed
    const pctUsed =
      budget > 0 ? Math.min(100, Math.round((used / budget) * 100)) : 0
    const overBudget = budget > 0 && used > budget
    return { category, budget, paid, committed, used, pctUsed, overBudget }
  })

  const totalBudget = budgetRows.reduce((s, b) => s + b.budget, 0)

  return {
    budgetYear: resolvedBudgetYear,
    totalPaid,
    totalGrns,
    onTimeGrns,
    onTimePct,
    totalSavings,
    totalFxDiff,
    openCommitment,
    totalBudget,
    vendorSpend,
    budgetRows,
  }
}

// ---------- Migrasi 07: Barang Keluar, Stok Opname, Stok Minimum ----------

export const STOCK_OUT_REASONS: ReadonlyArray<{
  value: StockOutReason
  label: string
}> = [
  { value: 'usage', label: 'Pemakaian' },
  { value: 'sale', label: 'Penjualan' },
  { value: 'damaged', label: 'Rusak' },
]

export function formatStockOutReason(code: StockOutReason): string {
  return STOCK_OUT_REASONS.find((r) => r.value === code)?.label ?? code
}

export function isItemLowStock(
  item: Pick<ProcItem, 'stock' | 'min_stock' | 'archived_at'>,
): boolean {
  const min = Number(item.min_stock ?? 0)
  return !item.archived_at && Number.isFinite(min) && min > 0 && Number(item.stock) <= min
}

export function getLowStockItems(items: ProcItem[]): ProcItem[] {
  return items
    .filter(isItemLowStock)
    .sort((a, b) => {
      const ratioA = Number(a.stock) / Math.max(0.01, Number(a.min_stock))
      const ratioB = Number(b.stock) / Math.max(0.01, Number(b.min_stock))
      if (ratioA !== ratioB) return ratioA - ratioB
      const deficitA = Number(a.min_stock) - Number(a.stock)
      const deficitB = Number(b.min_stock) - Number(b.stock)
      if (deficitB !== deficitA) return deficitB - deficitA
      return a.name.localeCompare(b.name, 'id')
    })
}

export function getSuggestedReorderQty(
  item: Pick<ProcItem, 'stock' | 'min_stock'>,
): number {
  const stock = Number(item.stock) || 0
  const min = Number(item.min_stock) || 0
  if (min <= 0) return 1
  return Math.max(1, Math.ceil(min * 2 - stock))
}

export function validateStockOutInput(
  item: Pick<ProcItem, 'stock' | 'unit' | 'archived_at'> | null,
  input: Pick<StockOutInput, 'date' | 'qty' | 'reason_code'>,
): { valid: boolean; error: string | null; stockAfter: number } {
  if (!item) {
    return { valid: false, error: 'Pilih barang terlebih dahulu.', stockAfter: 0 }
  }
  if (item.archived_at) {
    return { valid: false, error: 'Barang sudah diarsipkan.', stockAfter: Number(item.stock) }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test((input.date || '').trim())) {
    return { valid: false, error: 'Tanggal barang keluar wajib diisi.', stockAfter: Number(item.stock) }
  }
  if (!STOCK_OUT_REASONS.some((r) => r.value === input.reason_code)) {
    return { valid: false, error: 'Alasan barang keluar tidak valid.', stockAfter: Number(item.stock) }
  }
  const qty = roundQty2(Number(input.qty) || 0)
  if (!Number.isFinite(qty) || qty <= 0) {
    return { valid: false, error: 'Jumlah keluar harus lebih dari 0.', stockAfter: Number(item.stock) }
  }
  const stockAfter = roundQty2(Number(item.stock) - qty)
  if (stockAfter < 0) {
    return {
      valid: false,
      error: `Stok tidak mencukupi (tersedia ${item.stock} ${item.unit}, diminta ${qty} ${item.unit}).`,
      stockAfter,
    }
  }
  return { valid: true, error: null, stockAfter }
}

export function validateStockOpnameInput(
  item: Pick<ProcItem, 'stock' | 'unit' | 'archived_at'> | null,
  input: { date: string; physical_stock: number | null },
): { valid: boolean; error: string | null; delta: number } {
  if (!item) {
    return { valid: false, error: 'Pilih barang terlebih dahulu.', delta: 0 }
  }
  if (item.archived_at) {
    return { valid: false, error: 'Barang sudah diarsipkan.', delta: 0 }
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test((input.date || '').trim())) {
    return { valid: false, error: 'Tanggal stok opname wajib diisi.', delta: 0 }
  }
  if (
    input.physical_stock === null ||
    !Number.isFinite(Number(input.physical_stock)) ||
    Number(input.physical_stock) < 0
  ) {
    return { valid: false, error: 'Stok fisik tidak boleh negatif.', delta: 0 }
  }
  const phys = roundQty2(Number(input.physical_stock))
  const delta = roundQty2(phys - Number(item.stock))
  return { valid: true, error: null, delta }
}

export function canVoidStockMovement(
  mov: Pick<StockMovement, 'delta' | 'voided_at'>,
  currentStock: number,
  unit: string,
): { allowed: boolean; error: string | null; stockAfter: number } {
  if (mov.voided_at) {
    return { allowed: false, error: 'Mutasi stok sudah dibatalkan.', stockAfter: currentStock }
  }
  const stockAfter = roundQty2(Number(currentStock) - Number(mov.delta))
  if (stockAfter < 0) {
    return {
      allowed: false,
      error: `Tidak dapat membatalkan karena stok akan menjadi minus (${stockAfter} ${unit}).`,
      stockAfter,
    }
  }
  return { allowed: true, error: null, stockAfter }
}

// ============================================================
// Kontrol Tambahan Pengadaan & Vendor (Migrasi 08)
// ============================================================

/** Normalisasi nama orang: huruf kecil tanpa spasi untuk membandingkan peminta vs penyetuju. */
export function normalizePersonName(name: string | null | undefined): string {
  return (name ?? '').toLowerCase().replace(/\s+/g, '')
}

/** True bila peminta dan penyetuju adalah orang yang sama (abaikan huruf besar/kecil & spasi). */
export function isSamePersonName(
  requester: string | null | undefined,
  approver: string | null | undefined,
): boolean {
  const req = normalizePersonName(requester)
  const app = normalizePersonName(approver)
  return Boolean(req && req === app)
}

/** Validasi persetujuan PR: < 2 vendor aktif boleh disetujui, namun wajib isi alasan. */
export function validatePrDecision(
  pr: Pick<PurchaseRequest, 'id' | 'voided_at'> | null,
  quotes: Array<Pick<Quote, 'pr_id' | 'is_active' | 'is_chosen'>>,
  decision: 'approved' | 'rejected',
  note?: string | null,
): { valid: boolean; requiresReason: boolean; error: string | null } {
  if (!pr || pr.voided_at) {
    return { valid: false, requiresReason: false, error: 'Permintaan tidak ditemukan.' }
  }
  const activeQuotes = quotes.filter((q) => q.pr_id === pr.id && q.is_active)
  if (decision === 'approved' && !activeQuotes.some((q) => q.is_chosen)) {
    return {
      valid: false,
      requiresReason: false,
      error: 'Pilih vendor di tahap Penawaran sebelum menyetujui.',
    }
  }
  const requiresReason = decision === 'approved' && activeQuotes.length < 2
  if (requiresReason && !(note ?? '').trim()) {
    return {
      valid: false,
      requiresReason: true,
      error: 'Alasan wajib diisi bila menyetujui penawaran kurang dari 2 vendor.',
    }
  }
  return { valid: true, requiresReason, error: null }
}

/** Cari tagihan vendor aktif lain dari vendor yang sama dengan nomor tagihan sama (abaikan huruf besar/kecil). */
export function findDuplicateVendorInvoice<
  TInv extends Pick<VendorInvoice, 'id' | 'po_id' | 'invoice_number' | 'voided_at'>,
>(params: {
  poId: string
  vendorId: string
  invoiceNumber: string
  pos: Array<Pick<PurchaseOrder, 'id' | 'vendor_id'>>
  vendorInvoices: TInv[]
}): TInv | null {
  const normInv = (params.invoiceNumber || '').trim().toLowerCase()
  if (!normInv) return null
  const poVendorMap = new Map(params.pos.map((p) => [p.id, p.vendor_id]))
  for (const inv of params.vendorInvoices) {
    if (inv.voided_at) continue
    if (inv.po_id === params.poId) continue
    if (poVendorMap.get(inv.po_id) !== params.vendorId) continue
    if ((inv.invoice_number || '').trim().toLowerCase() === normInv) {
      return inv
    }
  }
  return null
}

/** Normalisasi nama vendor untuk pengecekan duplikat per buku. */
export function normalizeVendorName(name: string | null | undefined): string {
  return (name ?? '').trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Validasi telepon vendor: opsional, hanya angka, spasi, +, -, dan minimal 8 digit bila diisi. */
export function validateVendorPhone(rawPhone: string | null | undefined): {
  valid: boolean
  clean: string | null
  error: string | null
} {
  const clean = (rawPhone ?? '').trim()
  if (!clean) {
    return { valid: true, clean: null, error: null }
  }
  if (!/^[0-9+ -]+$/.test(clean)) {
    return {
      valid: false,
      clean,
      error: 'Telepon hanya boleh berisi angka, spasi, +, atau -.',
    }
  }
  const digits = clean.replace(/\D/g, '')
  if (digits.length < 8) {
    return {
      valid: false,
      clean,
      error: 'Nomor telepon minimal 8 digit.',
    }
  }
  return { valid: true, clean, error: null }
}

/** Validasi lengkap input vendor (nama unik dalam buku + format telepon). */
export function validateVendorInput(params: {
  workspaceId: string
  editingVendorId?: string | null
  name: string
  phone?: string | null
  vendors: Array<Pick<Vendor, 'id' | 'workspace_id' | 'name'>>
}): {
  valid: boolean
  cleanName: string
  cleanPhone: string | null
  error: string | null
} {
  const cleanName = (params.name || '').trim()
  if (!cleanName) {
    return { valid: false, cleanName: '', cleanPhone: null, error: 'Nama vendor wajib diisi.' }
  }
  const norm = normalizeVendorName(cleanName)
  const dup = params.vendors.find(
    (v) =>
      v.workspace_id === params.workspaceId &&
      v.id !== (params.editingVendorId ?? '') &&
      normalizeVendorName(v.name) === norm,
  )
  if (dup) {
    return {
      valid: false,
      cleanName,
      cleanPhone: null,
      error: `Nama vendor "${dup.name}" sudah ada di saku ini.`,
    }
  }
  const phoneRes = validateVendorPhone(params.phone)
  if (!phoneRes.valid) {
    return {
      valid: false,
      cleanName,
      cleanPhone: phoneRes.clean,
      error: phoneRes.error,
    }
  }
  return { valid: true, cleanName, cleanPhone: phoneRes.clean, error: null }
}
