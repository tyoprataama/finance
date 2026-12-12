import { describe, expect, it } from 'vitest'
import { balanceBefore, monthKey, resolveOpening } from '../balance'
import type { Transaction } from '../../types'

function tx(
  id: string,
  date: string,
  type: 'income' | 'expense',
  amount: number,
): Transaction {
  return {
    id,
    user_id: 'u1',
    category_id: null,
    type,
    amount,
    note: null,
    date,
    created_at: `${date}T00:00:00Z`,
  }
}

describe('balance carry-over', () => {
  const txs: Transaction[] = [
    tx('1', '2026-01-10', 'income', 1_000_000),
    tx('2', '2026-01-15', 'expense', 300_000),
    tx('3', '2026-02-05', 'income', 500_000),
    tx('4', '2026-02-20', 'expense', 200_000),
  ]

  it('menghitung saldo berjalan antarbulan otomatis', () => {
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

  it('memakai override manual saat ada dan meneruskannya ke bulan berikut', () => {
    const overrides = { '2026-02': 900_000 }
    expect(resolveOpening(txs, overrides, 2026, 1)).toEqual({
      opening: 900_000,
      isOverride: true,
    })
    expect(resolveOpening(txs, overrides, 2026, 2)).toEqual({
      opening: 1_200_000,
      isOverride: false,
    })
  })

  it('menghitung balanceBefore sebelum tanggal tertentu dalam bulan berjalan', () => {
    expect(balanceBefore(txs, {}, '2026-02-10')).toBe(1_200_000)
  })
})
