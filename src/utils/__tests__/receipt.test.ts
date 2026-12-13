import { describe, expect, it } from 'vitest'
import {
  calculateCashChange,
  calculateReceiptTotals,
  formatPaymentMethod,
  nextDemoReceiptNumber,
  parseQtyInput,
  terbilang,
} from '../receipt'

describe('receipt utilities', () => {
  it('mengubah angka menjadi kalimat terbilang Rupiah', () => {
    expect(terbilang(0)).toBe('Nol rupiah')
    expect(terbilang(1830000)).toBe('Satu juta delapan ratus tiga puluh ribu rupiah')
    expect(terbilang(11500)).toBe('Sebelas ribu lima ratus rupiah')
  })

  it('mengurai qty desimal berkoma dan bertitik serta menolak input tidak valid', () => {
    expect(parseQtyInput('2,5')).toEqual({ valid: true, value: 2.5, error: null })
    expect(parseQtyInput('2.5')).toEqual({ valid: true, value: 2.5, error: null })
    expect(parseQtyInput('3')).toEqual({ valid: true, value: 3, error: null })
    expect(parseQtyInput('0,25')).toEqual({ valid: true, value: 0.25, error: null })
    expect(parseQtyInput('1000')).toEqual({ valid: true, value: 1000, error: null })

    // 3+ desimal / pemisah ribuan ditolak agar "1.000" tidak dibaca 1
    for (const raw of ['1.000', '1,000', '1.234', '1.000.000']) {
      const res = parseQtyInput(raw)
      expect(res.valid).toBe(false)
      expect(res.error).toMatch(/tulis tanpa titik ribuan/i)
    }

    expect(parseQtyInput('0').valid).toBe(false)
    expect(parseQtyInput('-1').valid).toBe(false)
    expect(parseQtyInput('').valid).toBe(false)
    expect(parseQtyInput('2kg').valid).toBe(false)
    expect(parseQtyInput('1,2,3').valid).toBe(false)
  })

  it('menghitung total struk dan invoice berdasarkan tax_rate tersimpan', () => {
    const items = [
      { qty: 2, unit_price: 540000 },
      { qty: 10, unit_price: 85000 },
    ]
    // Invoice dengan tax_rate = 0 -> tanpa PPN
    expect(
      calculateReceiptTotals(items, 100000, 0, 'invoice'),
    ).toEqual({
      subtotal: 1930000,
      discount: 100000,
      dpp: 1830000,
      taxRate: 0,
      taxAmount: 0,
      total: 1830000,
    })

    // Invoice dengan tax_rate tersimpan 11% -> selalu dihitung meski PKP belakangan mati
    expect(
      calculateReceiptTotals(items, 100000, 11, 'invoice'),
    ).toEqual({
      subtotal: 1930000,
      discount: 100000,
      dpp: 1830000,
      taxRate: 11,
      taxAmount: 201300,
      total: 2031300,
    })

    // Struk thermal tetap tidak mengenakan PPN invoice
    expect(
      calculateReceiptTotals(items, 0, 11, 'receipt').taxRate,
    ).toBe(0)
  })

  it('menghasilkan nomor nota/invoice berurutan per bulan dan jenis dokumen', () => {
    const existing = ['NT-2612-001', 'NT-2612-003', 'INV/2026/12/002']
    expect(nextDemoReceiptNumber(existing, '2026-12-12', 'receipt')).toBe(
      'NT-2612-004',
    )
    expect(nextDemoReceiptNumber(existing, '2026-12-12', 'invoice')).toBe(
      'INV/2026/12/003',
    )
    expect(nextDemoReceiptNumber(existing, '2026-11-12', 'receipt')).toBe(
      'NT-2611-001',
    )
    expect(formatPaymentMethod('qris')).toBe('QRIS')
  })

  it('menghitung kembalian dan kekurangan pembayaran Tunai', () => {
    expect(calculateCashChange(100000, null)).toEqual({
      cashReceived: null,
      change: 0,
      shortage: 0,
      isShort: false,
    })
    expect(calculateCashChange(100000, 100000)).toEqual({
      cashReceived: 100000,
      change: 0,
      shortage: 0,
      isShort: false,
    })
    expect(calculateCashChange(100000, 150000)).toEqual({
      cashReceived: 150000,
      change: 50000,
      shortage: 0,
      isShort: false,
    })
    expect(calculateCashChange(100000, 75000)).toEqual({
      cashReceived: 75000,
      change: 0,
      shortage: 25000,
      isShort: true,
    })
  })
})
