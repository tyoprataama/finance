import type { DocType, PaymentMethod, ReceiptItemInput } from '@/types'

const UNITS = [
  '',
  'satu',
  'dua',
  'tiga',
  'empat',
  'lima',
  'enam',
  'tujuh',
  'delapan',
  'sembilan',
  'sepuluh',
  'sebelas',
]

function wordsUnderBillion(x: number): string {
  if (x < 12) return UNITS[x]
  if (x < 20) return `${wordsUnderBillion(x - 10)} belas`
  if (x < 100) {
    const rest = x % 10
    return `${wordsUnderBillion(Math.floor(x / 10))} puluh${rest ? ` ${wordsUnderBillion(rest)}` : ''}`
  }
  if (x < 200) {
    const rest = x % 100
    return `seratus${rest ? ` ${wordsUnderBillion(rest)}` : ''}`
  }
  if (x < 1000) {
    const rest = x % 100
    return `${wordsUnderBillion(Math.floor(x / 100))} ratus${rest ? ` ${wordsUnderBillion(rest)}` : ''}`
  }
  if (x < 2000) {
    const rest = x % 1000
    return `seribu${rest ? ` ${wordsUnderBillion(rest)}` : ''}`
  }
  if (x < 1_000_000) {
    const rest = x % 1000
    return `${wordsUnderBillion(Math.floor(x / 1000))} ribu${rest ? ` ${wordsUnderBillion(rest)}` : ''}`
  }
  if (x < 1_000_000_000) {
    const rest = x % 1_000_000
    return `${wordsUnderBillion(Math.floor(x / 1_000_000))} juta${rest ? ` ${wordsUnderBillion(rest)}` : ''}`
  }
  const rest = x % 1_000_000_000
  return `${wordsUnderBillion(Math.floor(x / 1_000_000_000))} miliar${rest ? ` ${wordsUnderBillion(rest)}` : ''}`
}

export function terbilang(n: number): string {
  const rounded = Math.round(Math.abs(n || 0))
  if (rounded === 0) return 'Nol rupiah'
  const text = wordsUnderBillion(rounded).trim()
  return `${text.charAt(0).toUpperCase()}${text.slice(1)} rupiah`
}

export interface ParsedQty {
  valid: boolean
  value: number
  error: string | null
}

/**
 * Mengurai qty desimal yang menerima titik ("2.5") maupun koma ("2,5").
 * Menolak nilai <= 0, kosong, atau teks non-angka.
 */
export function parseQtyInput(raw: string): ParsedQty {
  const s = raw.trim()
  if (!s) return { valid: false, value: 0, error: 'Qty wajib diisi.' }
  if (!/^\d+([.,]\d{1,2})?$/.test(s)) {
    if (/^\d[\d.,]*$/.test(s)) {
      return {
        valid: false,
        value: 0,
        error: 'Qty maksimal 2 desimal; tulis tanpa titik ribuan.',
      }
    }
    return { valid: false, value: 0, error: 'Qty harus berupa angka positif.' }
  }
  const n = Number(s.replace(',', '.'))
  if (!Number.isFinite(n) || n <= 0) {
    return { valid: false, value: 0, error: 'Qty harus lebih dari 0.' }
  }
  const rounded = Math.round(n * 100) / 100
  if (rounded <= 0) {
    return { valid: false, value: 0, error: 'Qty harus lebih dari 0.' }
  }
  return { valid: true, value: rounded, error: null }
}

export interface ReceiptTotals {
  subtotal: number
  discount: number
  dpp: number
  taxRate: number
  taxAmount: number
  total: number
}

/**
 * Menghitung ringkasan total nota/invoice dari `taxRate` yang tersimpan pada dokumen
 * (tidak tergantung status `is_pkp` usaha saat ini).
 */
export function calculateReceiptTotals(
  items: Pick<ReceiptItemInput, 'qty' | 'unit_price'>[],
  discount: number,
  taxRate: number,
  docType: DocType,
): ReceiptTotals {
  const subtotal = items.reduce(
    (sum, it) =>
      sum + Math.round((Number(it.qty) || 0) * (Number(it.unit_price) || 0)),
    0,
  )
  const cleanDisc = Math.max(0, Math.round(Number(discount) || 0))
  const dpp = Math.max(0, subtotal - cleanDisc)
  const effectiveTax =
    docType === 'invoice'
      ? Math.max(0, Math.min(100, Number(taxRate) || 0))
      : 0
  const taxAmount = Math.round(dpp * (effectiveTax / 100))
  return {
    subtotal,
    discount: cleanDisc,
    dpp,
    taxRate: effectiveTax,
    taxAmount,
    total: dpp + taxAmount,
  }
}

export interface CashChangeSummary {
  cashReceived: number | null
  change: number
  shortage: number
  isShort: boolean
}

/**
 * Menghitung kembalian / kekurangan pembayaran Tunai.
 * `cashReceived` null/undefined berarti uang pas (tanpa nilai uang diterima).
 */
export function calculateCashChange(
  total: number,
  cashReceived: number | null | undefined,
): CashChangeSummary {
  if (cashReceived == null || !Number.isFinite(cashReceived)) {
    return { cashReceived: null, change: 0, shortage: 0, isShort: false }
  }
  const cleanTotal = Math.round(Number(total) || 0)
  const received = Math.round(cashReceived)
  if (received < cleanTotal) {
    return {
      cashReceived: received,
      change: 0,
      shortage: cleanTotal - received,
      isShort: true,
    }
  }
  return {
    cashReceived: received,
    change: received - cleanTotal,
    shortage: 0,
    isShort: false,
  }
}

export function formatPaymentMethod(method: PaymentMethod | null | undefined): string {
  if (method === 'cash') return 'Tunai'
  if (method === 'qris') return 'QRIS'
  if (method === 'transfer') return 'Transfer'
  if (method === 'other') return 'Lainnya'
  return 'Tunai'
}

export function nextDemoReceiptNumber(
  existingNumbers: string[],
  dateISO: string,
  docType: DocType,
): string {
  const d = dateISO || new Date().toISOString().slice(0, 10)
  const yyyy = d.slice(0, 4)
  const yy = d.slice(2, 4)
  const mm = d.slice(5, 7)
  const prefix =
    docType === 'invoice' ? `INV/${yyyy}/${mm}/` : `NT-${yy}${mm}-`
  let maxSeq = 0
  for (const num of existingNumbers) {
    if (!num.startsWith(prefix)) continue
    const suffix = num.slice(prefix.length)
    if (/^\d+$/.test(suffix)) {
      maxSeq = Math.max(maxSeq, Number(suffix))
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`
}
