import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildPriceFields,
  fmtNetMoney,
  formatFxDiff,
  formatMoney,
  formatRate,
  parseMoneyInput,
  parseRateInput,
  rateDraft,
  roundMoney,
  toIDR,
} from '../currency'
import {
  buildQuoteComparisonRows,
  buildStageRows,
  calcFxDiff,
  calcOrderTotal,
  calcPaymentAmount,
  calcProcurementMetrics,
  calcQuoteTotal,
  evaluateVendorInvoiceMatch,
  hasChosenQuoteChanged,
  validateQuoteSelection,
} from '../procurement'
import {
  DEMO_BUSINESS_WS_ID as WS,
  demoCreateGrn,
  demoCreatePr,
  demoCreateVendor,
  demoDecidePr,
  demoIssuePo,
  demoPayVendorInvoice,
  demoSaveQuotes,
  demoSaveVendorInvoice,
  demoUpdateVendor,
  demoUpsertVendorPrice,
  demoVoidVendorPayment,
  getDemoProcurement,
  getDemoTransactions,
  resetDemoStore,
} from '@/lib/demo'

describe('pembulatan dan konversi mata uang', () => {
  it('membulatkan sesuai desimal tiap mata uang, setengah ke atas', () => {
    for (const c of ['USD', 'CNY', 'SGD', 'EUR', 'MYR'] as const) {
      expect(roundMoney(1.005, c)).toBe(1.01)
      expect(roundMoney(12.344, c)).toBe(12.34)
    }
    expect(roundMoney(150.5, 'JPY')).toBe(151)
    expect(roundMoney(150.49, 'JPY')).toBe(150)
    expect(roundMoney(999.5, 'IDR')).toBe(1000)
    expect(formatMoney(1250.5, 'USD')).toBe('USD 1.250,50')
    expect(formatMoney(1250, 'JPY')).toBe('JPY 1.250')
    expect(formatMoney(1250, 'IDR')).toBe('Rp1.250')
    expect(fmtNetMoney(-10, 'USD')).toBe('\u2212USD 10,00')
    expect(formatRate(16237.5)).toBe('Rp16.237,5')
  })

  it('mengubah ke rupiah bulat; rupiah tidak memakai kurs; asing tanpa kurs ditolak', () => {
    expect(toIDR(12.5, 16237)).toBe(202963)
    expect(buildPriceFields('USD', 26.5, 45, 16237)).toEqual({
      unit_price: 430281,
      shipping: 730665,
      currency: 'USD',
      fx_rate: 16237,
      unit_price_fx: 26.5,
      shipping_fx: 45,
    })
    expect(buildPriceFields('IDR', 5700, 1000)).toEqual({
      unit_price: 5700,
      shipping: 1000,
      currency: 'IDR',
      fx_rate: null,
      unit_price_fx: null,
      shipping_fx: null,
    })
    expect(() => buildPriceFields('USD', 10, 0)).toThrow('Kurs USD ke rupiah wajib diisi')
    expect(() => buildPriceFields('USD', 10, 0, 0)).toThrow('Kurs USD')
  })

  it('satu rumus total: kalikan dulu dalam mata uang asli, baru kurs', () => {
    const row = buildPriceFields('USD', 0.35, 0, 16237)
    const sum = calcOrderTotal(1000, row)
    expect(sum.total).toBe(350)
    expect(sum.totalIDR).toBe(5682950)
    // Cara lama (rupiah per satuan yang sudah dibulatkan) menghasilkan 5.683.000
    expect(calcQuoteTotal(1000, row.unit_price, row.shipping)).toBe(5683000)

    const yen = calcOrderTotal(3, buildPriceFields('JPY', 1250, 800, 108.25))
    expect([yen.total, yen.totalIDR]).toEqual([4550, 492538])
  })

  it('total rupiah sama dengan rumus lama, juga untuk data tanpa kolom mata uang', () => {
    for (const [qty, price, ship] of [[7, 1000, 15000], [2.5, 333, 0], [12, 187500, 50000]]) {
      const old = calcQuoteTotal(qty, price, ship)
      expect(calcOrderTotal(qty, { unit_price: price, shipping: ship }).totalIDR).toBe(old)
      expect(calcOrderTotal(qty, buildPriceFields('IDR', price, ship)).totalIDR).toBe(old)
    }
  })

  it('jumlah pecahan yang jatuh tepat di setengah rupiah dibulatkan sama seperti SQL', () => {
    expect(calcOrderTotal(319.46, { unit_price: 48275, shipping: 478 }).totalIDR).toBe(15422410)
  })

  it('membaca ketikan angka gaya Indonesia dan menolak yang rancu', () => {
    expect(parseMoneyInput('12,5', 'USD').value).toBe(12.5)
    expect(parseMoneyInput('12.50', 'USD').value).toBe(12.5)
    expect(parseMoneyInput('1.250,75', 'USD').value).toBe(1250.75)
    expect(parseMoneyInput('0,355', 'USD').valid).toBe(false)
    expect(parseMoneyInput('150,5', 'JPY').valid).toBe(false)
    expect(parseMoneyInput('0', 'USD').valid).toBe(false)
    expect(parseMoneyInput('0', 'USD', true).valid).toBe(true)
    expect(parseRateInput('16.237,5').value).toBe(16237.5)
    expect(parseRateInput('16237').value).toBe(16237)
    expect(parseRateInput('16,237').valid).toBe(false)
    expect(parseRateInput('').error).toBe('Kurs ke rupiah wajib diisi.')
  })

  it('memberi titik ribuan saat kurs diketik, tanpa merusak desimal', () => {
    const type = (text: string, currency: 'USD' | 'JPY') =>
      [...text].reduce((shown, ch) => rateDraft(shown + ch, currency), '')
    expect(type('18900', 'USD')).toBe('18.900')
    expect(type('18.900', 'USD')).toBe('18.900')
    expect(type('16237,5', 'USD')).toBe('16.237,5')
    expect(type('16237.50', 'USD')).toBe('16.237,50')
    expect(type('108.5', 'JPY')).toBe('108,5')
    expect(rateDraft('16237.50', 'USD')).toBe('16.237,50')
    expect(rateDraft('18.90', 'USD')).toBe('1.890') // satu angka dihapus
    expect(rateDraft('', 'USD')).toBe('')
    expect(parseRateInput(type('16237.50', 'USD')).value).toBe(16237.5)
  })
})

describe('3-way match dan selisih kurs', () => {
  const po = { ...buildPriceFields('USD', 0.35, 0, 16237), currency: 'USD' as const }

  it('kurs berubah bukan selisih; harga asli berbeda tetap selisih', () => {
    // total_amount sengaja dari kurs lain: yang dibandingkan hanya USD
    const ok = evaluateVendorInvoiceMatch(po, 1000, {
      qty_billed: 1000, total_amount: 5800000, total_fx: 350, resolution: 'none',
    })
    expect([ok.matchOk, ok.diff]).toEqual([true, 0])
    const over = evaluateVendorInvoiceMatch(po, 1000, {
      qty_billed: 1000, total_amount: 5845320, total_fx: 360, resolution: 'none',
    })
    expect([over.matchOk, over.diff]).toEqual([false, 10])
  })

  it('menghitung rugi, untung, dan tanpa selisih kurs', () => {
    const inv = { total_amount: 5682950, total_fx: 350 }
    const diffAt = (rate: number) => calcFxDiff(po, inv, calcPaymentAmount(po, inv, rate))
    expect(diffAt(16310)).toBe(25550)
    expect(diffAt(16100)).toBe(-47950)
    expect(diffAt(16237)).toBe(0)
    expect(formatFxDiff(25550)).toBe('Rugi kurs Rp25.550')
    expect(formatFxDiff(-47950)).toBe('Untung kurs Rp47.950')
    expect(() => calcPaymentAmount(po, inv, null)).toThrow('Kurs USD saat bayar wajib diisi')

    const idr = { total_amount: 22000, total_fx: null }
    expect(calcPaymentAmount({ currency: 'IDR' }, idr)).toBe(22000)
    expect(calcFxDiff({}, idr, 22000)).toBe(0)
  })

  it('kurs penawaran yang diubah meminta persetujuan ulang', () => {
    const q = { vendor_id: 'V', ...po }
    expect(hasChosenQuoteChanged(q, { ...q })).toBe(false)
    expect(
      hasChosenQuoteChanged(q, { vendor_id: 'V', ...buildPriceFields('USD', 0.35, 0, 16238) }),
    ).toBe(true)
  })
})

describe('alur vendor luar negeri di mode demo', () => {
  beforeEach(() => {
    resetDemoStore()
  })

  const data = () => getDemoProcurement(WS)
  const stages = () => {
    const d = data()
    return buildStageRows(d.prs, d.quotes, d.pos, d.items, d.grns, d.vendorInvoices, d.vendorPayments)
  }
  const metrics = () => {
    const d = data()
    return calcProcurementMetrics(d)
  }

  it('permintaan sampai pembayaran: kurs terkunci di PO, transaksi sebesar rupiah yang keluar', () => {
    const vendorId = demoCreateVendor(WS, {
      name: 'Shenzhen Uji Ltd.', specialty: null, city: 'Shenzhen', country: 'Tiongkok',
      currency: 'USD', phone: null, payment_term: 'Net 30',
    })
    const price = { vendor_id: vendorId, item_id: 'BRG-06', unit_price: 0.35, shipping: 0, lead_days: 7 }
    expect(() => demoUpsertVendorPrice(WS, { ...price, effective_date: '2026-12-01' })).toThrow('Kurs USD')
    demoUpsertVendorPrice(WS, { ...price, unit_price: 0.4, effective_date: '2026-12-01', fx_rate: 16000 })
    demoUpsertVendorPrice(WS, { ...price, effective_date: '2026-12-05', fx_rate: 16237 })
    const vp = data().vendorPrices.find((p) => p.vendor_id === vendorId)!
    expect(vp.history[0]).toMatchObject({
      unit_price: 6400, currency: 'USD', fx_rate: 16000, unit_price_fx: 0.4, shipping_fx: 0,
    })

    const prId = demoCreatePr(WS, {
      item_id: 'BRG-06', qty: 1000, date: '2026-12-11', need_date: '2026-12-20',
      requester: 'Agus', approver: 'Rina',
    })
    const d = data()
    const pr = d.prs.find((p) => p.id === prId)!
    const rows = buildQuoteComparisonRows(pr, d.vendors, d.vendorPrices, d.quotes)
      .map((r) => ({ ...r, is_chosen: r.vendor_id === vendorId }))
    const noRate = rows.map((r) => (r.vendor_id === vendorId ? { ...r, fx_rate: null } : r))
    expect(validateQuoteSelection(pr.qty, noRate, '', false).error).toContain('kurs USD')
    const check = validateQuoteSelection(pr.qty, rows, 'Uji impor', false)
    expect(check.chosenTotal).toBe(5682950)
    demoSaveQuotes(prId, check.payload, 'Uji impor')
    demoDecidePr(prId, 'approved', 'Uji')

    const poId = demoIssuePo(prId, { date: '2026-12-12', eta_date: '2026-12-19' })
    expect(data().pos.find((p) => p.id === poId)).toMatchObject({
      currency: 'USD', fx_rate: 16237, unit_price_fx: 0.35, total_fx: 350, total_amount: 5682950,
    })
    expect(stages()[3].find((r) => r.poId === poId)?.original).toEqual({ currency: 'USD', value: 350 })

    demoCreateGrn(poId, { date: '2026-12-15', qty_received: 1000, qty_rejected: 0 })
    demoSaveVendorInvoice(poId, {
      invoice_number: 'SZ-1', date: '2026-12-15', qty_billed: 1000, unit_price: 0.35, shipping: 0,
    })
    expect(stages()[5].find((r) => r.poId === poId)).toMatchObject({
      billedAmount: 350, diff: 0, currency: 'USD',
    })

    const before = metrics()
    const pay = { date: '2026-12-16', payment_method: 'transfer' as const }
    expect(() => demoPayVendorInvoice(poId, pay)).toThrow('Kurs USD saat bayar wajib diisi')
    const payId = demoPayVendorInvoice(poId, { ...pay, fx_rate: 16310.5 })
    const paid = data().vendorPayments.find((p) => p.id === payId)!
    expect([paid.amount, paid.fx_rate]).toEqual([5708675, 16310.5])
    const tx = getDemoTransactions(WS).find((t) => t.id === paid.transaction_id)!
    expect(tx.amount).toBe(5708675)
    expect(tx.note).toContain('USD 350,00 x kurs 16.310,5')

    // Selisih kurs terpisah: angka hemat tidak berubah oleh kurs bayar
    const after = metrics()
    expect(after.totalFxDiff - before.totalFxDiff).toBe(25725)
    demoVoidVendorPayment(payId, 'Ulang dengan kurs lain')
    demoPayVendorInvoice(poId, { ...pay, fx_rate: 16000 })
    expect(metrics().totalSavings).toBe(after.totalSavings)
    expect(metrics().totalFxDiff - before.totalFxDiff).toBe(-82950)
  })

  it('mata uang vendor diganti: harga lama tersimpan tetapi tidak masuk penawaran baru', () => {
    const vendor = data().vendors.find((v) => v.id === 'V-06')!
    const pr = { ...data().prs.find((p) => p.id === 'PR-DEMO-12')!, id: 'PR-BARU' }
    const rowOf = () => {
      const d = data()
      return buildQuoteComparisonRows(pr, d.vendors, d.vendorPrices, d.quotes).find((r) => r.vendor_id === 'V-06')!
    }
    expect(rowOf()).toMatchObject({ currency: 'USD', unit_price_fx: 23.5, fx_rate: 18237 })
    demoUpdateVendor('V-06', { ...vendor, currency: 'CNY' })
    expect(rowOf()).toMatchObject({ currency: 'CNY', unit_price: null, fx_rate: null })
    expect(data().vendorPrices.find((p) => p.vendor_id === 'V-06')?.unit_price_fx).toBe(23.5)
  })

  it('vendor contoh lunas dengan rugi kurs dan transaksi pasangannya sama', () => {
    const d = data()
    const po = d.pos.find((p) => p.id === 'PO-DEMO-08')!
    const inv = d.vendorInvoices.find((v) => v.po_id === po.id)!
    const pay = d.vendorPayments.find((p) => p.po_id === po.id)!
    expect([po.total_fx, po.total_amount, pay.amount]).toEqual([280, 5106360, 5126800])
    expect(calcFxDiff(po, inv, pay.amount)).toBe(20440)
    expect(getDemoTransactions(WS).find((t) => t.id === pay.transaction_id)?.amount).toBe(pay.amount)
  })
})
