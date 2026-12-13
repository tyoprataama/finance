import type {
  ProcurementStage,
  ProcItem,
  PurchaseOrder,
  PurchaseRequest,
  Quote,
  QuoteDraftRow,
  QuoteInput,
  Vendor,
  VendorPrice,
} from '@/types'

/** Pembulatan nilai baris (qty x harga satuan) ke rupiah bulat agar sama dengan SQL round(..., 0). */
export function calcLineAmount(qty: number, unitPrice: number): number {
  return Math.round((Number(qty) || 0) * Math.round(Number(unitPrice) || 0))
}

/** Aturan 6.4: Ongkir hanya dihitung sekali per PO; total = bulat(qty * harga) + ongkir. */
export function calcQuoteTotal(
  qty: number,
  unitPrice: number,
  shipping: number,
): number {
  return calcLineAmount(qty, unitPrice) + Math.max(0, Math.round(Number(shipping) || 0))
}

/** Selisih total terhadap harga acuan (total penawaran - (qty * harga acuan)). Negatif berarti lebih murah/hemat. */
export function calcRefDiff(
  qty: number,
  unitPrice: number,
  shipping: number,
  refPrice: number,
): number {
  return calcQuoteTotal(qty, unitPrice, shipping) - calcLineAmount(qty, refPrice)
}

/** Aturan 6.4: Angka hemat vs acuan memasukkan ongkir sekali per PO. */
export function calcSavingsVsRef(
  qty: number,
  unitPrice: number,
  shipping: number,
  refPrice: number,
): number {
  return calcLineAmount(qty, refPrice) - calcQuoteTotal(qty, unitPrice, shipping)
}

export interface ProcurementCaseSummary {
  pr: PurchaseRequest
  quotes: Quote[]
  chosenQuote: Quote | null
  activePo: PurchaseOrder | null
  isQuoteLocked: boolean
}

export function getProcurementCase(
  pr: PurchaseRequest,
  quotes: Quote[],
  pos: PurchaseOrder[],
): ProcurementCaseSummary {
  const activeQuotes = quotes.filter((q) => q.pr_id === pr.id && q.is_active)
  const chosenQuote = activeQuotes.find((q) => q.is_chosen) ?? null
  const activePo = pos.find((p) => p.pr_id === pr.id && !p.voided_at) ?? null
  return {
    pr,
    quotes: activeQuotes,
    chosenQuote,
    activePo,
    isQuoteLocked: Boolean(activePo),
  }
}

export function hasChosenQuoteChanged(
  qty: number,
  prevChosen: Pick<Quote, 'vendor_id' | 'unit_price' | 'shipping'> | null | undefined,
  nextChosen: Pick<QuoteInput, 'vendor_id' | 'unit_price' | 'shipping'> | null | undefined,
): boolean {
  if (!prevChosen && !nextChosen) return false
  if (!prevChosen || !nextChosen) return true
  const prevPrice = Math.round(Number(prevChosen.unit_price))
  const nextPrice = Math.round(Number(nextChosen.unit_price))
  const prevShip = Math.max(0, Math.round(Number(prevChosen.shipping) || 0))
  const nextShip = Math.max(0, Math.round(Number(nextChosen.shipping) || 0))
  return (
    prevChosen.vendor_id !== nextChosen.vendor_id ||
    prevPrice !== nextPrice ||
    prevShip !== nextShip ||
    calcQuoteTotal(qty, prevPrice, prevShip) !==
      calcQuoteTotal(qty, nextPrice, nextShip)
  )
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
    const vp = vendorPrices.find((p) => p.vendor_id === v.id && p.item_id === pr.item_id)
    const saved = activeSaved.find((q) => q.vendor_id === v.id)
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
      orig_price: vp ? Number(vp.unit_price) : null,
      is_modified: Boolean(saved?.is_modified),
      is_chosen: Boolean(saved?.is_chosen),
    }
  })

  if (!rows.some((r) => r.is_chosen)) {
    const priced = rows
      .filter((r) => r.unit_price != null && r.unit_price > 0)
      .sort(
        (a, b) =>
          calcQuoteTotal(pr.qty, a.unit_price!, a.shipping) -
          calcQuoteTotal(pr.qty, b.unit_price!, b.shipping),
      )
    if (priced[0]) priced[0].is_chosen = true
  }

  return rows
}

export interface QuoteRowMetrics {
  hasPrice: boolean
  total: number | null
  diffRef: number | null
  isCheapest: boolean
}

export function getMinQuoteTotal(
  qty: number,
  rows: Array<Pick<QuoteDraftRow, 'unit_price' | 'shipping'>>,
): number | null {
  const totals = rows
    .filter((r) => r.unit_price != null && Number(r.unit_price) > 0)
    .map((r) => calcQuoteTotal(qty, Number(r.unit_price), Number(r.shipping) || 0))
  return totals.length > 0 ? Math.min(...totals) : null
}

export function evaluateQuoteRow(
  qty: number,
  refPrice: number,
  minTotal: number | null,
  row: Pick<QuoteDraftRow, 'unit_price' | 'shipping'>,
): QuoteRowMetrics {
  const hasPrice = row.unit_price != null && Number(row.unit_price) > 0
  if (!hasPrice) {
    return { hasPrice: false, total: null, diffRef: null, isCheapest: false }
  }
  const price = Number(row.unit_price)
  const ship = Number(row.shipping) || 0
  const total = calcQuoteTotal(qty, price, ship)
  const diffRef = calcRefDiff(qty, price, ship, refPrice)
  const isCheapest = minTotal !== null && total === minTotal
  return { hasPrice: true, total, diffRef, isCheapest }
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
  const chosenTotal = calcQuoteTotal(qty, chosen.unit_price, chosen.shipping)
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
    unit_price: Math.round(Number(r.unit_price)),
    shipping: Math.max(0, Math.round(Number(r.shipping) || 0)),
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
export type StageActionKind = 'rfq' | 'case' | 'create-po' | 'print-po'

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
}

export interface Stage2Row {
  key: string
  prId: string
  number: string
  itemName: string
  vendorCount: number
  chosenVendor: string
  total: number
  status: StageStatus
  actionLabel: string
  actionKind: StageActionKind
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
  status: StageStatus
  actionLabel: string
  actionKind: StageActionKind
}

export type StageRow = Stage1Row | Stage2Row | Stage3Row

/**
 * Aturan 6.2: "Perlu tindakan" = ada tindakan yang benar-benar belum selesai di tab ini.
 * Cetak PO pada PO terbit bukan tugas tertunda (`needsAction === false`).
 */
export function needsAction(row: Pick<StageRow, 'status' | 'actionKind'>): boolean {
  return row.status !== 'Selesai' && row.actionKind !== 'print-po'
}

export interface ProcurementStages {
  1: Stage1Row[]
  2: Stage2Row[]
  3: Stage3Row[]
}

/**
 * Aturan 6.2 (Fase 3 = 3 tahap aktif: Permintaan, Penawaran, Pesanan).
 * Satu dokumen hanya berstatus Perlu tindakan di tepat satu tab.
 */
export function buildStageRows(
  prs: PurchaseRequest[],
  quotes: Quote[],
  pos: PurchaseOrder[],
  _items?: ProcItem[],
): ProcurementStages {
  const t1: Stage1Row[] = prs.map((pr) => {
    const info = getProcurementCase(pr, quotes, pos)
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
    }
  })

  const t2: Stage2Row[] = prs
    .filter((pr) => !pr.voided_at)
    .map((pr): Stage2Row | null => {
      const info = getProcurementCase(pr, quotes, pos)
      if (info.quotes.length === 0) return null
      const chosen = info.chosenQuote
      const total = chosen
        ? calcQuoteTotal(pr.qty, chosen.unit_price, chosen.shipping)
        : 0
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
        total,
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
    const info = getProcurementCase(pr, quotes, pos)
    const total = info.chosenQuote
      ? calcQuoteTotal(pr.qty, info.chosenQuote.unit_price, info.chosenQuote.shipping)
      : 0
    return {
      key: `pending-${pr.id}`,
      prId: pr.id,
      poId: null,
      number: `(${pr.number})`,
      vendorName: info.chosenQuote?.vendor_name ?? '—',
      itemName: pr.item_name,
      qtyLabel: `${pr.qty} ${pr.unit}`,
      total,
      status: 'Perlu tindakan',
      actionLabel: 'Terbitkan PO',
      actionKind: 'create-po',
    }
  })

  const t3Pos: Stage3Row[] = pos.map((po) => {
    const status: StageStatus = po.voided_at ? 'Bermasalah' : 'Selesai'
    return {
      key: po.id,
      prId: po.pr_id,
      poId: po.id,
      number: po.number,
      vendorName: po.vendor_name,
      itemName: po.item_name,
      qtyLabel: `${po.qty_ordered} ${po.unit}`,
      total: Number(po.total_amount),
      status,
      actionLabel: po.voided_at ? 'Lihat' : 'Cetak PO',
      actionKind: po.voided_at ? 'case' : 'print-po',
    }
  })

  return { 1: t1, 2: t2, 3: [...t3Pending, ...t3Pos] }
}

export function countTabNeedsAction(
  stages: ProcurementStages,
  tab: ProcurementStage,
): number {
  return (stages[tab] ?? []).filter(needsAction).length
}

export function nextDemoProcNumber(
  existingNumbers: string[],
  prefix: 'PR' | 'PO',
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
