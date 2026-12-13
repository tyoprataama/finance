import { describe, expect, it } from 'vitest'
import {
  balanceAtEnd,
  balanceBefore,
  monthKey,
  resolveOpening,
  summarizeRangeBalance,
} from '../balance'
import { buildReport } from '../report'
import type { Transaction } from '@/types'

function tx(
  id: string,
  date: string,
  type: 'income' | 'expense',
  amount: number,
  voided_at: string | null = null,
): Transaction {
  return {
    id,
    user_id: 'u1',
    category_id: null,
    type,
    amount,
    note: null,
    date,
    voided_at,
    created_at: `${date}T00:00:00Z`,
  }
}

describe('balance carry-over & voided filtering', () => {
  const txs: Transaction[] = [
    tx('1', '2026-01-10', 'income', 1_000_000),
    tx('2', '2026-01-15', 'expense', 300_000),
    tx('2v', '2026-01-18', 'expense', 500_000, '2026-01-19T00:00:00Z'),
    tx('3', '2026-02-05', 'income', 500_000),
    tx('3v', '2026-02-06', 'income', 999_000, '2026-02-07T00:00:00Z'),
    tx('4', '2026-02-20', 'expense', 200_000),
  ]

  it('mengabaikan transaksi yang sudah dibatalkan (voided_at != null) di saldo berjalan', () => {
    expect(monthKey(2026, 0)).toBe('2026-01')
    expect(resolveOpening(txs, {}, 2026, 0)).toEqual({
      opening: 0,
      isOverride: false,
    })
    expect(resolveOpening(txs, {}, 2026, 1)).toEqual({
      opening: 700_000,
      isOverride: false,
    })
    expect(resolveOpening(txs, {}, 2026, 2)).toEqual({
      opening: 1_000_000,
      isOverride: false,
    })
  })

  it('memakai override manual saat ada dan mengabaikan voided di balanceBefore', () => {
    const overrides = { '2026-02': 900_000 }
    expect(resolveOpening(txs, overrides, 2026, 1)).toEqual({
      opening: 900_000,
      isOverride: true,
    })
    expect(resolveOpening(txs, overrides, 2026, 2)).toEqual({
      opening: 1_200_000,
      isOverride: false,
    })
    expect(balanceBefore(txs, {}, '2026-02-10')).toBe(1_200_000)
  })

  it('mengabaikan transaksi dibatalkan saat membangun model laporan ekspor', () => {
    const rep = buildReport({
      transactions: txs,
      categories: [],
      periodLabel: '2026',
      opening: 0,
    })
    expect(rep.income).toBe(1_500_000)
    expect(rep.expense).toBe(500_000)
    expect(rep.rows).toHaveLength(4)
  })

  it('menghitung saldo berantai isian tengah periode pada rentang Semua/Tahun/Kustom dan mengabaikan isian sesudah rentang', () => {
    // Kasus acuan: Jan net -10, isian Mar = 100, net Mar +5 -> Selisih Semua = 105
    const rangeTxs: Transaction[] = [
      tx('jan-1', '2026-01-10', 'expense', 10),
      tx('mar-1', '2026-03-15', 'income', 5),
    ]
    const overrides = {
      '2026-03': 100,
      '2026-04': 999, // di luar rentang Q1; tidak boleh mempengaruhi rentang Jan-Mar
      '2027-01': 888, // sesudah tahun 2026; tidak boleh mempengaruhi rentang 2026
    }

    // Rentang Jan s.d. Mar (mengabaikan isian Apr = 999 dan Jan 2027 = 888)
    const janMar = summarizeRangeBalance(
      rangeTxs,
      overrides,
      '2026-01-01',
      '2026-03-31',
    )
    expect(janMar.closing).toBe(105)
    expect(janMar.effectiveOpening).toBe(110) // Selisih (105) - masuk (5) + keluar (10)
    expect(janMar.incomeWithCarry).toBe(115)
    expect(janMar.expense).toBe(10)

    // Mode Semua/Tahun 2026 (hanya ada isian Mar = 100 di dalam tahun 2026)
    const yearSummary = summarizeRangeBalance(
      rangeTxs,
      { '2026-03': 100, '2027-01': 888 },
      '2026-01-01',
      '2026-12-31',
    )
    expect(yearSummary.closing).toBe(105)
    expect(yearSummary.effectiveOpening).toBe(110)
    expect(yearSummary.incomeWithCarry).toBe(115)

    // Rentang Jan s.d. Feb tidak boleh memakai isian Mar = 100
    expect(balanceAtEnd(rangeTxs, overrides, '2026-02-28')).toBe(-10)
    const janFeb = summarizeRangeBalance(
      rangeTxs,
      overrides,
      '2026-01-01',
      '2026-02-28',
    )
    expect(janFeb.closing).toBe(-10)
    expect(janFeb.effectiveOpening).toBe(0)

    // Konsistensi model laporan ekspor Excel/PDF/Word
    const rep = buildReport({
      transactions: rangeTxs,
      categories: [],
      periodLabel: 'Tahun 2026',
      opening: balanceBefore(rangeTxs, overrides, '2026-01-01'),
      overrides: { '2026-03': 100, '2027-01': 888 },
      startISO: '2026-01-01',
      endISO: '2026-12-31',
    })
    expect(rep.closing).toBe(105)
    expect(rep.opening).toBe(110)
    expect(rep.incomeWithCarry).toBe(115)
    expect(rep.expense).toBe(10)
    expect(rep.rows.map((r) => r.balance)).toEqual([-10, 100, 105])
    expect(rep.rows.reduce((s, r) => s + r.income, 0)).toBe(rep.incomeWithCarry)
    expect(rep.rows.reduce((s, r) => s + r.expense, 0)).toBe(rep.expense)
  })
})
