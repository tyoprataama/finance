import type { Transaction } from '@/types'

/** Month key in 'YYYY-MM' form. month is 0-based. */
export function monthKey(year: number, month: number): string {
  return `${year}-${String(month + 1).padStart(2, '0')}`
}

/**
 * Resolve the opening balance ("sisa bulan lalu") for a given month.
 * Transaksi yang sudah dibatalkan (voided_at != null) tidak dihitung.
 */
export function resolveOpening(
  transactions: Transaction[],
  overrides: Record<string, number>,
  year: number,
  month: number,
): { opening: number; isOverride: boolean } {
  const target = monthKey(year, month)
  if (overrides[target] != null) {
    return { opening: overrides[target], isOverride: true }
  }

  const net = new Map<string, number>()
  let earliest = target
  for (const t of transactions) {
    if (t.voided_at) continue
    const k = t.date.slice(0, 7)
    const delta = t.type === 'income' ? Number(t.amount) : -Number(t.amount)
    net.set(k, (net.get(k) ?? 0) + delta)
    if (k < earliest) earliest = k
  }
  for (const k of Object.keys(overrides)) {
    if (k < earliest) earliest = k
  }

  if (target <= earliest) return { opening: 0, isOverride: false }

  let opening = 0
  let y = Number(earliest.slice(0, 4))
  let m = Number(earliest.slice(5, 7))
  for (let guard = 0; guard < 100000; guard++) {
    const k = `${y}-${String(m).padStart(2, '0')}`
    if (k >= target) break
    const openThis = overrides[k] != null ? overrides[k] : opening
    opening = openThis + (net.get(k) ?? 0)
    m++
    if (m > 12) {
      m = 1
      y++
    }
  }
  return { opening, isOverride: false }
}

/**
 * Running balance immediately BEFORE a given date, consistent with the monthly
 * ledger above. Transaksi dibatalkan (voided_at) dilewati.
 */
export function balanceBefore(
  transactions: Transaction[],
  overrides: Record<string, number>,
  dateISO: string,
): number {
  const y = Number(dateISO.slice(0, 4))
  const m0 = Number(dateISO.slice(5, 7)) - 1
  const { opening } = resolveOpening(transactions, overrides, y, m0)
  const monthPrefix = dateISO.slice(0, 7)
  let bal = opening
  for (const t of transactions) {
    if (t.voided_at) continue
    if (t.date >= dateISO) continue
    if (t.date.slice(0, 7) !== monthPrefix) continue
    bal += t.type === 'income' ? Number(t.amount) : -Number(t.amount)
  }
  return bal
}

/**
 * Saldo akhir pada tanggal `endISO` (inklusif), dihitung berantai dengan seluruh
 * isian manual `finance_monthly_balances` sampai bulan `endISO` (tanpa isian sesudahnya).
 */
export function balanceAtEnd(
  transactions: Transaction[],
  overrides: Record<string, number>,
  endISO: string,
): number {
  const y = Number(endISO.slice(0, 4))
  const m0 = Number(endISO.slice(5, 7)) - 1
  const { opening } = resolveOpening(transactions, overrides, y, m0)
  const monthPrefix = endISO.slice(0, 7)
  let bal = opening
  for (const t of transactions) {
    if (t.voided_at) continue
    if (t.date > endISO) continue
    if (t.date.slice(0, 7) !== monthPrefix) continue
    bal += t.type === 'income' ? Number(t.amount) : -Number(t.amount)
  }
  return bal
}

export interface RangeBalanceSummary {
  startOpening: number
  income: number
  expense: number
  closing: number
  effectiveOpening: number
  incomeWithCarry: number
}

/**
 * Ringkasan pemasukan, pengeluaran, saldo akhir (`Selisih`), dan baris "saldo awal"
 * efektif untuk rentang `[startISO, endISO]`, memperhitungkan semua isian manual
 * di awal maupun tengah rentang (tanpa memakai isian bulan sesudah rentang).
 */
export function summarizeRangeBalance(
  transactions: Transaction[],
  overrides: Record<string, number>,
  startISO: string,
  endISO: string,
): RangeBalanceSummary {
  let income = 0
  let expense = 0
  for (const t of transactions) {
    if (t.voided_at) continue
    if (t.date < startISO || t.date > endISO) continue
    const amt = Number(t.amount)
    if (t.type === 'income') income += amt
    else expense += amt
  }
  const startOpening = balanceBefore(transactions, overrides, startISO)
  const closing = balanceAtEnd(transactions, overrides, endISO)
  const effectiveOpening = closing - income + expense
  return {
    startOpening,
    income,
    expense,
    closing,
    effectiveOpening,
    incomeWithCarry: income + effectiveOpening,
  }
}
