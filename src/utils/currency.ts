import type { Currency, FxFields } from '@/types'
import { formatIDR, formatNominalDraft, parseNominalInput, type ParsedNominal } from './format'

export const CURRENCIES: ReadonlyArray<{ code: Currency; label: string }> = [
  { code: 'IDR', label: 'Rupiah' },
  { code: 'USD', label: 'Dolar AS' },
  { code: 'CNY', label: 'Yuan Tiongkok' },
  { code: 'SGD', label: 'Dolar Singapura' },
  { code: 'EUR', label: 'Euro' },
  { code: 'JPY', label: 'Yen Jepang' },
  { code: 'MYR', label: 'Ringgit Malaysia' },
]

export const DEFAULT_COUNTRY = 'Indonesia'

/** Data sebelum Migrasi 10 tidak punya kolom mata uang: dianggap rupiah. */
export function currencyOf(row: { currency?: Currency } | null | undefined): Currency {
  return row?.currency ?? 'IDR'
}

export function isForeign(row: { currency?: Currency } | null | undefined): boolean {
  return currencyOf(row) !== 'IDR'
}

/** Sama dengan finance_currency_decimals di Migrasi 10. */
export function currencyDecimals(currency: Currency): number {
  return currency === 'IDR' || currency === 'JPY' ? 0 : 2
}

/** Setengah ke atas seperti numeric Postgres; toPrecision membuang galat biner (1,005 x 100 = 100,4999...). */
function roundHalfUp(value: number, decimals: number): number {
  const factor = 10 ** decimals
  return Math.round(Number(((Number(value) || 0) * factor).toPrecision(15))) / factor
}

export function roundMoney(value: number, currency: Currency): number {
  return roundHalfUp(value, currencyDecimals(currency))
}

export function roundRate(rate: number): number {
  return roundHalfUp(rate, 4)
}

export function toIDR(amount: number, rate: number): number {
  return roundHalfUp((Number(amount) || 0) * (Number(rate) || 0), 0)
}

export interface PriceFields extends FxFields {
  unit_price: number
  shipping: number
}

/**
 * Mengubah harga & ongkir dalam mata uang vendor menjadi kolom yang disimpan:
 * unit_price/shipping selalu rupiah, nilai asli dan kurs di kolom *_fx.
 */
export function buildPriceFields(
  currency: Currency,
  unitPrice: number,
  shipping: number,
  fxRate?: number | null,
): Required<PriceFields> {
  if (currency === 'IDR') {
    return {
      unit_price: Math.round(Number(unitPrice) || 0),
      shipping: Math.max(0, Math.round(Number(shipping) || 0)),
      currency,
      fx_rate: null,
      unit_price_fx: null,
      shipping_fx: null,
    }
  }
  const rate = roundRate(Number(fxRate) || 0)
  if (rate <= 0) throw new Error(`Kurs ${currency} ke rupiah wajib diisi.`)
  const unitFx = roundMoney(unitPrice, currency)
  const shipFx = Math.max(0, roundMoney(shipping, currency))
  return {
    unit_price: toIDR(unitFx, rate),
    shipping: toIDR(shipFx, rate),
    currency,
    fx_rate: rate,
    unit_price_fx: unitFx,
    shipping_fx: shipFx,
  }
}

/** Harga satuan & ongkir dalam mata uang asli dokumen. */
export function originalPrice(row: PriceFields): {
  currency: Currency
  unitPrice: number
  shipping: number
} {
  const currency = currencyOf(row)
  return currency === 'IDR'
    ? { currency, unitPrice: Number(row.unit_price), shipping: Number(row.shipping) || 0 }
    : {
        currency,
        unitPrice: Number(row.unit_price_fx) || 0,
        shipping: Number(row.shipping_fx) || 0,
      }
}

export function formatMoney(value: number, currency: Currency): string {
  if (currency === 'IDR') return formatIDR(value)
  const digits = currencyDecimals(currency)
  return `${currency} ${roundMoney(value, currency).toLocaleString('id-ID', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })}`
}

export function fmtNetMoney(value: number, currency: Currency): string {
  const v = roundMoney(value, currency)
  if (v === 0) return formatMoney(0, currency)
  return `${v > 0 ? '+' : '\u2212'}${formatMoney(Math.abs(v), currency)}`
}

export function formatRate(rate: number | null | undefined): string {
  return `Rp${(Number(rate) || 0).toLocaleString('id-ID', { maximumFractionDigits: 4 })}`
}

/** "Rugi kurs Rp22.630" / "Untung kurs Rp…"; selisih positif = rupiah keluar lebih besar dari kurs PO. */
export function formatFxDiff(diff: number): string {
  if (diff === 0) return 'Tidak ada selisih kurs'
  return `${diff > 0 ? 'Rugi' : 'Untung'} kurs ${formatIDR(Math.abs(diff))}`
}

/** Label satuan di kolom isian: Rp atau kode mata uang. */
export function currencyLabel(currency: Currency): string {
  return currency === 'IDR' ? 'Rp' : currency
}

/** Nilai angka menjadi teks isian (koma desimal). */
export function moneyToInput(value: number, currency: Currency): string {
  return value.toLocaleString('id-ID', { maximumFractionDigits: currencyDecimals(currency) })
}

export function rateToInput(rate: number | null | undefined): string {
  return rate ? formatRate(rate).slice(2) : ''
}

/** Ketikan rupiah diberi titik ribuan; mata uang asing dibiarkan karena titik bisa berarti desimal. */
export function moneyDraft(raw: string, currency: Currency): string {
  return currency === 'IDR' ? formatNominalDraft(raw) : raw
}

/**
 * Ketikan kurs diberi titik ribuan. Titik setelah angka kurs yang sudah utuh dibaca desimal,
 * supaya "16237.50" dari bukti bank tidak menjadi 1.623.750 (kurs yen hanya ratusan rupiah).
 */
export function rateDraft(raw: string, currency: Currency): string {
  const whole = currency === 'JPY' ? 3 : 4
  const decimalDot = new RegExp(`^(\\d{${whole},}(?=\\.\\d*$)|\\d{1,3}(?:\\.\\d{3})+(?=\\.$))\\.`)
  const [int, ...rest] = raw.replace(decimalDot, '$1,').split(',')
  return [formatNominalDraft(int), ...rest].join(',')
}

/**
 * Angka desimal gaya Indonesia. "12.50" dibaca 12,5 karena bukan pola ribuan;
 * "16,237" ditolak karena bisa berarti 16 atau 16 ribu.
 */
function parseDecimalInput(raw: string, maxDecimals: number, allowZero: boolean): ParsedNominal {
  const fail = (error: string): ParsedNominal => ({ valid: false, value: 0, error })
  const s = String(raw ?? '').replace(/\s/g, '')
  if (!s) return fail('Nominal wajib diisi.')
  if (/[^0-9.,]/.test(s)) return fail('Nominal hanya boleh angka, titik, dan koma.')

  let normalized: string
  if (/^[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(s)) {
    normalized = s.replace(/\./g, '').replace(',', '.')
  } else if (/^\d+([.,]\d+)?$/.test(s)) {
    normalized = s.replace(',', '.')
  } else {
    return fail('Tulis dengan titik untuk ribuan dan koma untuk desimal (contoh: 1.250,50).')
  }
  const commaPart = s.split(',')[1] ?? ''
  if (commaPart.length === 3) {
    return fail('Gunakan titik untuk pemisah ribuan, bukan koma (contoh: 18.250).')
  }
  if ((normalized.split('.')[1] ?? '').length > maxDecimals) {
    return fail(
      maxDecimals === 0
        ? 'Mata uang ini tidak memakai angka desimal.'
        : `Maksimal ${maxDecimals} angka di belakang koma.`,
    )
  }
  const value = Number(normalized)
  if (!Number.isFinite(value) || (!allowZero && value <= 0)) {
    return fail('Nominal harus lebih dari 0.')
  }
  return { valid: true, value, error: null }
}

export function parseMoneyInput(
  raw: string,
  currency: Currency,
  allowZero = false,
): ParsedNominal {
  return currency === 'IDR'
    ? parseNominalInput(raw, allowZero)
    : parseDecimalInput(raw, currencyDecimals(currency), allowZero)
}

export function parseRateInput(raw: string): ParsedNominal {
  if (!String(raw ?? '').trim()) {
    return { valid: false, value: 0, error: 'Kurs ke rupiah wajib diisi.' }
  }
  const parsed = parseDecimalInput(raw, 4, false)
  return parsed.valid ? parsed : { ...parsed, error: `Kurs: ${parsed.error}` }
}
