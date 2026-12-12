export function formatIDR(value: number): string {
  const n = Math.round(value || 0)
  return new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  })
    .format(n)
    .replace(/\s/g, '')
}

export function fmtIn(value: number): string {
  const v = Math.round(value || 0)
  if (v === 0) return 'Rp0'
  return `${v > 0 ? '+' : '\u2212'}${formatIDR(Math.abs(v))}`
}

export function fmtOut(value: number): string {
  const v = Math.round(value || 0)
  if (v === 0) return 'Rp0'
  return `\u2212${formatIDR(Math.abs(v))}`
}

export function fmtNet(value: number): string {
  const v = Math.round(value || 0)
  if (v === 0) return 'Rp0'
  return `${v > 0 ? '+' : '\u2212'}${formatIDR(Math.abs(v))}`
}

export function formatNumber(value: number): string {
  return new Intl.NumberFormat('id-ID').format(Math.round(value || 0))
}

/** Compact Rupiah for chart axes, e.g. 1 jt / 3 rb / 4 M */
export function formatCompactIDR(value: number): string {
  const abs = Math.abs(value)
  if (abs === 0) return '0'
  if (abs >= 1_000_000_000) return `${trim(value / 1_000_000_000)} M`
  if (abs >= 1_000_000) return `${trim(value / 1_000_000)} jt`
  if (abs >= 1_000) return `${trim(value / 1_000)} rb`
  return formatNumber(value)
}

function trim(n: number): string {
  return n
    .toLocaleString('id-ID', { maximumFractionDigits: 1 })
    .replace(',0', '')
}

/** Keep only digit characters (for currency inputs). */
export function digitsOnly(s: string): string {
  return s.replace(/[^0-9]/g, '')
}

/** Group a digit string with id-ID thousands separators, e.g. '100000' -> '100.000'. */
export function groupThousands(digits: string): string {
  const clean = digitsOnly(digits)
  if (!clean) return ''
  return Number(clean).toLocaleString('id-ID')
}

/**
 * Format ketikan mentah saat mengetik nominal:
 * - jika hanya angka dan titik ribuan, format pemisah ribuan otomatis;
 * - jika ada koma desimal (mis. "45.000,50") atau huruf/karakter lain (mis. "15rb"),
 *   biarkan apa adanya agar validasi saat submit dapat memberi pesan error yang tepat.
 */
export function formatNominalDraft(raw: string): string {
  if (!raw) return ''
  if (!/^[0-9.]+$/.test(raw)) return raw
  const clean = raw.replace(/\./g, '')
  if (!clean) return ''
  return Number(clean).toLocaleString('id-ID')
}

export interface ParsedNominal {
  valid: boolean
  value: number
  error: string | null
}

/**
 * Validasi input nominal sesuai Aturan 6.1:
 * - Tolak input kosong atau yang mengandung huruf (mis. "15rb").
 * - Tolak karakter selain angka, titik, koma, dan spasi.
 * - Tolak koma yang diikuti 3 angka atau lebih (mis. "45,000" atau "1,000,000").
 * - Buang bagian desimal setelah koma (mis. "45.000,50" menjadi 45000).
 */
export function parseNominalInput(raw: string, allowZero = false): ParsedNominal {
  const s = String(raw ?? '').trim()
  if (!s) return { valid: false, value: 0, error: 'Nominal wajib diisi.' }
  if (/[a-zA-Z]/.test(s)) {
    return {
      valid: false,
      value: 0,
      error: 'Nominal hanya boleh angka (tanpa huruf).',
    }
  }
  if (/[^0-9.,\s]/.test(s)) {
    return { valid: false, value: 0, error: 'Karakter pada nominal tidak valid.' }
  }
  const parts = s.split(',')
  if (parts.length > 2) {
    return {
      valid: false,
      value: 0,
      error: 'Gunakan titik untuk pemisah ribuan, bukan koma (contoh: 45.000).',
    }
  }
  if (parts.length === 2) {
    const decPart = parts[1].trim()
    if (/^\d{3,}$/.test(decPart)) {
      return {
        valid: false,
        value: 0,
        error: 'Gunakan titik untuk pemisah ribuan, bukan koma (contoh: 45.000).',
      }
    }
    if (!/^\d{1,2}$/.test(decPart)) {
      return {
        valid: false,
        value: 0,
        error: 'Format koma desimal tidak valid (maksimal 2 angka setelah koma).',
      }
    }
  }
  const intPart = parts[0].replace(/\D/g, '')
  if (!intPart) return { valid: false, value: 0, error: 'Nominal tidak valid.' }
  const val = Number(intPart)
  if (!Number.isFinite(val) || (!allowZero && val <= 0)) {
    return {
      valid: false,
      value: 0,
      error: allowZero
        ? 'Nominal tidak boleh negatif.'
        : 'Nominal harus lebih dari 0.',
    }
  }
  return { valid: true, value: val, error: null }
}

export interface NiceAxis {
  step: number
  top: number
  ticks: number[]
}

export function niceAxisStep(maxVal: number, tickCount = 4): NiceAxis {
  if (!Number.isFinite(maxVal) || maxVal <= 0) {
    return {
      step: 250_000,
      top: 1_000_000,
      ticks: [0, 250_000, 500_000, 750_000, 1_000_000],
    }
  }
  const rawStep = maxVal / Math.max(1, tickCount)
  const pow = 10 ** Math.floor(Math.log10(rawStep))
  const fraction = rawStep / pow
  const niceFraction =
    fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10
  const step = niceFraction * pow
  const count = Math.max(1, Math.ceil(maxVal / step))
  const ticks: number[] = []
  for (let i = 0; i <= count; i++) {
    ticks.push(i * step)
  }
  return { step, top: ticks[ticks.length - 1], ticks }
}

export const MONTHS_ID = [
  'Januari',
  'Februari',
  'Maret',
  'April',
  'Mei',
  'Juni',
  'Juli',
  'Agustus',
  'September',
  'Oktober',
  'November',
  'Desember',
]

export const MONTHS_SHORT_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
]

const DAYS_ID = [
  'Minggu',
  'Senin',
  'Selasa',
  'Rabu',
  'Kamis',
  'Jumat',
  'Sabtu',
]

export function formatDateID(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`)
  return `${d.getDate()} ${MONTHS_ID[d.getMonth()]} ${d.getFullYear()}`
}

/** Format ringkas sesuai acuan v4: "11 Des 2026". */
export function formatDateShortID(dateStr: string): string {
  if (!dateStr) return '—'
  const d = new Date(`${dateStr}T00:00:00`)
  return `${d.getDate()} ${MONTHS_SHORT_ID[d.getMonth()]} ${d.getFullYear()}`
}

/** Format kepala grup harian: "Jumat, 11 Des 2026". */
export function formatDayFullID(dateStr: string): string {
  if (!dateStr) return '—'
  const d = new Date(`${dateStr}T00:00:00`)
  return `${DAYS_ID[d.getDay()]}, ${d.getDate()} ${MONTHS_SHORT_ID[d.getMonth()]} ${d.getFullYear()}`
}

/** Returns today as YYYY-MM-DD in local time. */
export function todayISO(): string {
  const d = new Date()
  const tz = d.getTimezoneOffset() * 60000
  return new Date(d.getTime() - tz).toISOString().slice(0, 10)
}

/** Shift an ISO YYYY-MM-DD date by delta days. */
export function shiftDateISO(baseISO: string, deltaDays: number): string {
  const d = new Date(`${baseISO}T00:00:00`)
  d.setDate(d.getDate() + deltaDays)
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

/** First day of a month as YYYY-MM-DD. month is 0-based. */
export function monthStartISO(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}-01`
}

/** Last day of a month as YYYY-MM-DD. month is 0-based. */
export function monthEndISO(year: number, month: number): string {
  const d = new Date(year, month + 1, 0)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`
}

export function monthLabel(year: number, month: number): string {
  return `${MONTHS_ID[month]} ${year}`
}
