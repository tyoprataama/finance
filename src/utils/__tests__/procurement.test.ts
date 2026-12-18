import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_PO_NUMBER_FORMAT,
  ROMAN_MONTHS,
  buildQuoteComparisonRows,
  buildStageRows,
  calcLineAmount,
  calcProcurementMetrics,
  calcQuoteTotal,
  calcRefDiff,
  calcSavingsVsRef,
  calcVendorOnTime,
  canClosePoShort,
  canRecordVendorInvoice,
  canVoidGrn,
  canVoidStockMovement,
  countTabNeedsAction,
  evaluateVendorInvoiceMatch,
  findDuplicateVendorInvoice,
  formatPoNumber,
  getLowStockItems,
  getProcurementCase,
  getSuggestedReorderQty,
  isItemLowStock,
  isSamePersonName,
  needsAction,
  nextPoNumber,
  normalizePersonName,
  normalizeVendorName,
  parseNonNegativeQtyInput,
  validateGrnInput,
  validatePoNumberFormat,
  validatePrDecision,
  validateQuoteSelection,
  validateStockOpnameInput,
  validateStockOutInput,
  validateVendorInput,
  validateVendorPhone,
} from '../procurement'
import {
  DEMO_BUSINESS_WS_ID,
  DEMO_PERSONAL_WS_ID,
  demoClosePoShort,
  demoCreateGrn,
  demoCreateItem,
  demoCreatePr,
  demoCreateStockOpname,
  demoCreateStockOut,
  demoCreateVendor,
  demoUpdateVendor,
  demoDecidePr,
  demoIssuePo,
  demoPayVendorInvoice,
  demoResolveVendorInvoice,
  demoSaveQuotes,
  demoSaveVendorInvoice,
  demoSetItemMinStock,
  demoUpdateItem,
  demoUpdateWorkspace,
  demoUpsertProcurementBudget,
  demoUpsertVendorPrice,
  demoVoidGrn,
  demoVoidPo,
  demoVoidPr,
  demoVoidStockMovement,
  demoVoidTransaction,
  demoVoidVendorPayment,
  getDemoCategories,
  getDemoOpenings,
  getDemoProcurement,
  getDemoReceipts,
  getDemoTransactions,
  getDemoWorkspaces,
  resetDemoStore,
} from '@/lib/demo'
import { summarizeRangeBalance } from '../balance'
import { todayISO } from '../format'
import { calculateReceiptTotals } from '../receipt'

describe('aturan pengadaan murni 6.2-6.4 & pembulatan rupiah', () => {
  beforeEach(() => {
    resetDemoStore()
  })

  it('membulatkan nilai baris ke rupiah bulat dan menghitung ongkir sekali per PO (Aturan 6.4)', () => {
    // 2.5 x 1.001 = 2.502,5 -> 2.503 + ongkir 15.000 = 17.503 (identik dengan SQL round(..., 0))
    expect(calcLineAmount(2.5, 1001)).toBe(2503)
    expect(calcQuoteTotal(2.5, 1001, 15000)).toBe(17503)

    // Total acuan: 10 x 295.000 = 2.950.000
    // Penawaran: 10 x 285.000 + ongkir 25.000 = 2.875.000 -> selisih acuan = -75.000, hemat = +75.000
    expect(calcRefDiff(10, { unit_price: 285000, shipping: 25000 }, 295000)).toBe(-75000)
    expect(calcSavingsVsRef(10, { unit_price: 285000, shipping: 25000 }, 295000)).toBe(75000)
  })

  it('mengambil harga murni dari daftar harga vendor & membiarkan vendor tanpa harga kosong (Aturan 6.3)', () => {
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    // Buat PR untuk BRG-02 (NPK): V-03 sengaja tidak punya harga BRG-02 di seed
    const prId = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-02',
      qty: 5,
      date: '2026-12-12',
      need_date: '2026-12-16',
      requester: 'Pak Agus',
      approver: 'Budi Santoso (Pemilik)',
      note: 'Pemupukan susulan',
    })
    const pr = getDemoProcurement(DEMO_BUSINESS_WS_ID).prs.find(
      (p) => p.id === prId,
    )!
    const rows = buildQuoteComparisonRows(
      pr,
      proc.vendors,
      proc.vendorPrices,
      proc.quotes,
    )

    const v3 = rows.find((r) => r.vendor_id === 'V-03')!
    expect(v3.unit_price).toBeNull()
    expect(v3.source_date).toBeNull()

    const v1 = rows.find((r) => r.vendor_id === 'V-01')!
    expect(v1.unit_price).toBe(335000)
    expect(v1.is_chosen).toBe(true) // V-01 termurah vs V-02 (340000)
  })

  it('mewajibkan alasan jika memilih vendor non-termurah & mengunci penawaran setelah PO terbit (Aturan 6.3)', () => {
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const pr = proc.prs.find((p) => p.id === 'PR-DEMO-01')!
    const rows = buildQuoteComparisonRows(
      pr,
      proc.vendors,
      proc.vendorPrices,
      proc.quotes,
    ).map((r) => ({
      ...r,
      // Paksa pilih V-01 (72.000 x 15 + 15.000 = 1.095.000) padahal V-04 lebih murah (70.000 x 15 + 20.000 = 1.070.000)
      is_chosen: r.vendor_id === 'V-01',
    }))

    const noReason = validateQuoteSelection(pr.qty, rows, '   ', false)
    expect(noReason.valid).toBe(false)
    expect(noReason.needsReason).toBe(true)
    expect(noReason.error).toMatch(/Alasan wajib/i)

    const withReason = validateQuoteSelection(
      pr.qty,
      rows,
      'Pengiriman lebih cepat',
      false,
    )
    expect(withReason.valid).toBe(true)

    const lockedCheck = validateQuoteSelection(
      pr.qty,
      rows,
      'Pengiriman lebih cepat',
      true,
    )
    expect(lockedCheck.valid).toBe(false)
    expect(lockedCheck.error).toMatch(/terkunci/i)
  })

  it('tahap pengadaan 6.2 menempatkan dokumen hanya perlu tindakan di satu tab dan menghitung angka tab dengan tepat', () => {
    const initial = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const stages0 = buildStageRows(
      initial.prs,
      initial.quotes,
      initial.pos,
      initial.items,
      initial.grns,
      initial.vendorInvoices,
      initial.vendorPayments,
    )
    // Seed lengkap: [Tab1:1 (PR-DEMO-01), Tab2:2 (Menunggu+Ditolak), Tab3:1 (Perlu PO), Tab4:2, Tab5:2, Tab6:1]
    expect(countTabNeedsAction(stages0, 1)).toBe(1)
    expect(countTabNeedsAction(stages0, 2)).toBe(2)
    expect(countTabNeedsAction(stages0, 3)).toBe(1)
    // PO yang sudah terbit punya aksi 'Cetak PO' -> tidak dihitung perlu tindakan
    expect(
      stages0[3]
        .filter((r) => r.poId)
        .every((r) => !needsAction(r)),
    ).toBe(true)

    // Simpan penawaran untuk PR-DEMO-01 -> Tab 1 turun jadi 0, Tab 2 naik jadi 3 (Menunggu persetujuan)
    const pr1 = initial.prs.find((p) => p.id === 'PR-DEMO-01')!
    const draft = buildQuoteComparisonRows(
      pr1,
      initial.vendors,
      initial.vendorPrices,
      initial.quotes,
    )
    const check = validateQuoteSelection(pr1.qty, draft, '', false)
    demoSaveQuotes(pr1.id, check.payload, null)

    const afterQuote = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const stages1 = buildStageRows(
      afterQuote.prs,
      afterQuote.quotes,
      afterQuote.pos,
      afterQuote.items,
      afterQuote.grns,
      afterQuote.vendorInvoices,
      afterQuote.vendorPayments,
    )
    expect(countTabNeedsAction(stages1, 1)).toBe(0)
    expect(countTabNeedsAction(stages1, 2)).toBe(3)
    expect(countTabNeedsAction(stages1, 3)).toBe(1)

    // Setujui PR-DEMO-01 -> Tab 2 turun jadi 2, Tab 3 naik jadi 2 (Terbitkan PO)
    demoDecidePr(pr1.id, 'approved')
    const afterApprove = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const stages2 = buildStageRows(
      afterApprove.prs,
      afterApprove.quotes,
      afterApprove.pos,
      afterApprove.items,
      afterApprove.grns,
      afterApprove.vendorInvoices,
      afterApprove.vendorPayments,
    )
    expect(countTabNeedsAction(stages2, 2)).toBe(2)
    expect(countTabNeedsAction(stages2, 3)).toBe(2)
  })

  it('idempoten saat terbitkan PO 2x, menyimpan riwayat harga vendor, dan tidak mengubah saldo "Semua" buku lama', () => {
    const today = todayISO()
    const yyyy = today.slice(0, 4)
    const rangeStart = `${Number(yyyy) - 1}-01-01`
    const rangeEnd = `${yyyy}-12-31`
    const personalBefore = summarizeRangeBalance(
      getDemoTransactions(DEMO_PERSONAL_WS_ID),
      {},
      rangeStart,
      rangeEnd,
    ).closing
    const bizBefore = summarizeRangeBalance(
      getDemoTransactions(DEMO_BUSINESS_WS_ID),
      {},
      rangeStart,
      rangeEnd,
    ).closing

    const vId = demoCreateVendor(DEMO_BUSINESS_WS_ID, {
      name: 'Vendor Baru',
      payment_term: 'Net 14',
    })
    const itemId = demoCreateItem(DEMO_BUSINESS_WS_ID, {
      name: 'Pupuk Uji',
      category_name: 'Pupuk & Bibit',
      unit: 'kg',
      ref_price: 1200,
      stock: 5,
    })
    demoUpsertVendorPrice(DEMO_BUSINESS_WS_ID, {
      vendor_id: vId,
      item_id: itemId,
      unit_price: 1001,
      shipping: 15000,
      lead_days: 2,
      effective_date: '2026-12-01',
    })
    demoUpsertVendorPrice(DEMO_BUSINESS_WS_ID, {
      vendor_id: vId,
      item_id: itemId,
      unit_price: 1050,
      shipping: 10000,
      lead_days: 1,
      effective_date: '2026-12-05',
    })
    const vp = getDemoProcurement(DEMO_BUSINESS_WS_ID).vendorPrices.find(
      (x) => x.vendor_id === vId && x.item_id === itemId,
    )!
    expect(vp.history).toHaveLength(1)
    expect(vp.history[0].unit_price).toBe(1001)

    const prId = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: itemId,
      qty: 2.5,
      date: '2026-12-10',
      need_date: '2026-12-15',
      requester: 'Agus',
      approver: 'Budi Santoso (Pemilik)',
    })
    demoSaveQuotes(
      prId,
      [
        {
          vendor_id: vId,
          unit_price: 1001,
          shipping: 15000,
          lead_days: 2,
          payment_term: 'Net 14',
          source_date: '2026-12-05',
          is_modified: true,
          is_chosen: true,
        },
      ],
      null,
    )
    demoDecidePr(prId, 'approved', 'Vendor tunggal siap kirim')
    const po1 = demoIssuePo(prId, {
      date: '2026-12-12',
      eta_date: '2026-12-14',
    })
    const po2 = demoIssuePo(prId, {
      date: '2026-12-12',
      eta_date: '2026-12-14',
    })
    expect(po1).toBe(po2)

    const procAfter = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const c = getProcurementCase(
      procAfter.prs.find((p) => p.id === prId)!,
      procAfter.quotes,
      procAfter.pos,
    )
    expect(c.isQuoteLocked).toBe(true)
    expect(c.activePo?.total_amount).toBe(17503)

    expect(() =>
      demoSaveQuotes(
        prId,
        [
          {
            vendor_id: vId,
            unit_price: 1000,
            shipping: 0,
            lead_days: 2,
            payment_term: 'Net 14',
            source_date: '2026-12-05',
            is_modified: false,
            is_chosen: true,
          },
        ],
        null,
      ),
    ).toThrow(/terkunci/i)

    demoVoidPo(po1, 'Uji batal')
    demoVoidPr(prId, 'Uji batal')

    // Fase 3 tidak mengubah saldo transaksi Fase 1-2
    expect(
      summarizeRangeBalance(
        getDemoTransactions(DEMO_PERSONAL_WS_ID),
        {},
        rangeStart,
        rangeEnd,
      ).closing,
    ).toBe(personalBefore)
    expect(
      summarizeRangeBalance(
        getDemoTransactions(DEMO_BUSINESS_WS_ID),
        {},
        rangeStart,
        rangeEnd,
      ).closing,
    ).toBe(bizBefore)
  })

  it('mereset persetujuan ke pending bila pemenang/harga/ongkir berubah dan memvalidasi tanggal PR/PO', () => {
    // 1. Tolak PR jika tanggal butuh < tanggal PR
    expect(() =>
      demoCreatePr(DEMO_BUSINESS_WS_ID, {
        item_id: 'BRG-03',
        qty: 5,
        date: '2026-12-13',
        need_date: '2026-12-01',
        requester: 'Agus',
        approver: 'Budi Santoso (Direktur)',
      }),
    ).toThrow(/Tanggal butuh tidak boleh sebelum tanggal permintaan/i)

    const initial = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const prId = 'PR-DEMO-01'
    const pr = initial.prs.find((p) => p.id === prId)!
    const draft = buildQuoteComparisonRows(
      pr,
      initial.vendors,
      initial.vendorPrices,
      initial.quotes,
    )
    const check = validateQuoteSelection(pr.qty, draft, '', false)
    demoSaveQuotes(prId, check.payload, null)

    // Ditolak -> ubah harga -> status kembali 'pending' agar bisa diajukan ulang
    demoDecidePr(prId, 'rejected', 'Kemahalan')
    let curPr = getDemoProcurement(DEMO_BUSINESS_WS_ID).prs.find(
      (p) => p.id === prId,
    )!
    expect(curPr.approval_status).toBe('rejected')

    const modifiedPayload = check.payload.map((q) =>
      q.is_chosen ? { ...q, unit_price: q.unit_price - 1000, is_modified: true } : q,
    )
    demoSaveQuotes(prId, modifiedPayload, null)
    curPr = getDemoProcurement(DEMO_BUSINESS_WS_ID).prs.find(
      (p) => p.id === prId,
    )!
    expect(curPr.approval_status).toBe('pending')
    expect(curPr.approved_at).toBeNull()
    expect(curPr.approval_note).toBeNull()

    // Setujui -> simpan ulang TANPA ubah pemenang/harga/ongkir -> tetap 'approved'
    demoDecidePr(prId, 'approved', 'Oke disetujui')
    demoSaveQuotes(prId, modifiedPayload, null)
    curPr = getDemoProcurement(DEMO_BUSINESS_WS_ID).prs.find(
      (p) => p.id === prId,
    )!
    expect(curPr.approval_status).toBe('approved')

    // Setujui -> ganti pemenang/harga -> status kembali 'pending' & terbitkan PO ditolak
    const changedWinnerPayload = modifiedPayload.map((q) => ({
      ...q,
      is_chosen: !q.is_chosen,
    }))
    demoSaveQuotes(prId, changedWinnerPayload, 'Stok lebih cepat')
    curPr = getDemoProcurement(DEMO_BUSINESS_WS_ID).prs.find(
      (p) => p.id === prId,
    )!
    expect(curPr.approval_status).toBe('pending')
    expect(curPr.approved_at).toBeNull()
    expect(curPr.approval_note).toBeNull()

    expect(() =>
      demoIssuePo(prId, { date: '2026-12-13', eta_date: '2026-12-15' }),
    ).toThrow(/harus disetujui/i)

    // Setujui ulang -> tolak target tiba < tanggal PO -> terbitkan PO tanggal valid berhasil
    demoDecidePr(prId, 'approved', 'Setuju ulang')
    expect(() =>
      demoIssuePo(prId, { date: '2026-12-13', eta_date: '2026-11-01' }),
    ).toThrow(/Target tiba tidak boleh sebelum tanggal PO/i)

    const poId = demoIssuePo(prId, {
      date: '2026-12-13',
      eta_date: '2026-12-15',
    })
    expect(poId).toBeTruthy()
  })

  it('pembentukan nomor PO: validasi template, token romawi/bulan, reset tahunan, anti-bentrok, dan urutan lanjut saat format diganti', () => {
    expect(validatePoNumberFormat('').valid).toBe(false)
    expect(validatePoNumberFormat('PO-{TAHUN}-001').valid).toBe(false)
    expect(validatePoNumberFormat('PO-{NOMOR}').valid).toBe(false)
    expect(validatePoNumberFormat(DEFAULT_PO_NUMBER_FORMAT).valid).toBe(true)
    expect(
      validatePoNumberFormat('{NOMOR}/PO/TMS/{ROMAWI}/{TAHUN}').valid,
    ).toBe(true)

    expect(
      formatPoNumber('{NOMOR}/PO/TMS/{ROMAWI}/{TAHUN}', 1, '2026-01-05'),
    ).toBe('001/PO/TMS/I/2026')
    expect(
      formatPoNumber('{NOMOR}-{BULAN}-{ROMAWI}-{TAHUN}', 12, '2026-12-13'),
    ).toBe('012-12-XII-2026')
    expect(formatPoNumber('PO-{TAHUN}-{NOMOR}', 1005, '2026-12-13')).toBe(
      'PO-2026-1005',
    )

    // Tahun baru mulai 001; ganti format di tahun sama melanjutkan jumlah PO tahun itu + 1; bentrok naik +1
    const existing = [
      { number: 'PO-2026-001', date: '2026-03-01' },
      { number: '002/PO/TMS/XII/2026', date: '2026-12-01' },
    ]
    // 2 PO di 2026 -> seq 3
    expect(
      nextPoNumber(existing, '2026-12-13', '{NOMOR}/PO/TMS/{ROMAWI}/{TAHUN}'),
    ).toBe('003/PO/TMS/XII/2026')
    // Tabrakan -> naik dari seq 1 -> 002 tidak dipakai? Tunggu: 2 PO di 2026 + seq 2 bentrok -> naik ke 3
    expect(
      nextPoNumber(
        [{ number: '002/PO/TMS/XII/2026', date: '2026-12-01' }],
        '2026-12-13',
        '{NOMOR}/PO/TMS/{ROMAWI}/{TAHUN}',
      ),
    ).toBe('003/PO/TMS/XII/2026')
    // Tahun 2027 (0 PO) -> reset ke 001
    expect(
      nextPoNumber(existing, '2027-01-05', '{NOMOR}/PO/TMS/{ROMAWI}/{TAHUN}'),
    ).toBe('001/PO/TMS/I/2027')

    // Integrasi demo: ubah format buku Bisnis -> PO lama tidak berubah, PO baru mengikuti format baru
    const today = todayISO()
    const yyyy = today.slice(0, 4)
    const monthRoman = ROMAN_MONTHS[Number(today.slice(5, 7)) - 1]
    const oldPoCount = getDemoProcurement(DEMO_BUSINESS_WS_ID).pos.filter((p) =>
      p.date.startsWith(`${yyyy}-`),
    ).length
    const oldPoNumber = getDemoProcurement(DEMO_BUSINESS_WS_ID).pos[0].number

    expect(() =>
      demoUpdateWorkspace(DEMO_BUSINESS_WS_ID, {
        po_number_format: 'PO-TANPA-TOKEN',
      }),
    ).toThrow(/wajib berisi/i)

    demoUpdateWorkspace(DEMO_BUSINESS_WS_ID, {
      po_number_format: '{NOMOR}/PO/TMS/{ROMAWI}/{TAHUN}',
    })
    const initial = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const prId = 'PR-DEMO-01'
    const pr = initial.prs.find((p) => p.id === prId)!
    const draft = buildQuoteComparisonRows(
      pr,
      initial.vendors,
      initial.vendorPrices,
      initial.quotes,
    )
    const check = validateQuoteSelection(pr.qty, draft, '', false)
    demoSaveQuotes(prId, check.payload, null)
    demoDecidePr(prId, 'approved')
    const newPoId = demoIssuePo(prId, {
      date: today,
      eta_date: today,
    })
    const after = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const expectedSeq = String(oldPoCount + 1).padStart(3, '0')
    expect(after.pos.find((p) => p.id === newPoId)?.number).toBe(
      `${expectedSeq}/PO/TMS/${monthRoman}/${yyyy}`,
    )
    expect(after.pos.some((p) => p.number === oldPoNumber)).toBe(true)
  })
})

describe('aturan pengadaan Fase 4 (6.2, 6.5–6.8, 6.10–6.11)', () => {
  beforeEach(() => {
    resetDemoStore()
  })

  it('seed demo memiliki angka 6 tab akurat [1, 2, 1, 2, 2, 1], PO-DEMO-07 sudah tutup sisa, dan batal btx-pay-1 membuka bayar PO-DEMO-07', () => {
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const po07 = proc.pos.find((p) => p.id === 'PO-DEMO-07')!
    expect(po07.closed_short).toBe(true)
    expect(po07.close_reason).toBeTruthy()

    const stages = buildStageRows(
      proc.prs,
      proc.quotes,
      proc.pos,
      proc.items,
      proc.grns,
      proc.vendorInvoices,
      proc.vendorPayments,
    )
    expect(countTabNeedsAction(stages, 1)).toBe(1) // PR-DEMO-01
    expect(countTabNeedsAction(stages, 2)).toBe(2) // PR-DEMO-02 (Menunggu) + PR-DEMO-03 (Ditolak)
    expect(countTabNeedsAction(stages, 3)).toBe(1) // PR-DEMO-04 (Terbitkan PO)
    expect(countTabNeedsAction(stages, 4)).toBe(2) // PO-DEMO-02 + PO-DEMO-03
    expect(countTabNeedsAction(stages, 5)).toBe(2) // PO-DEMO-04 + PO-DEMO-05
    expect(countTabNeedsAction(stages, 6)).toBe(1) // PO-DEMO-06 (Siap dibayar)

    const pay07 = proc.vendorPayments.find((p) => p.po_id === 'PO-DEMO-07')!
    expect(pay07.transaction_id).toBe('btx-pay-1')
    demoVoidTransaction('btx-pay-1', 'Uji batal transaksi pembayaran PO-DEMO-07')

    const afterVoid = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(
      afterVoid.vendorPayments.find((p) => p.id === pay07.id)?.voided_at,
    ).toBeTruthy()
    const stagesAfter = buildStageRows(
      afterVoid.prs,
      afterVoid.quotes,
      afterVoid.pos,
      afterVoid.items,
      afterVoid.grns,
      afterVoid.vendorInvoices,
      afterVoid.vendorPayments,
    )
    expect(countTabNeedsAction(stagesAfter, 6)).toBe(2)
    expect(
      stagesAfter[6].some(
        (r) => r.poId === 'PO-DEMO-07' && r.actionKind === 'pay',
      ),
    ).toBe(true)
  })

  it('Aturan 6.5 & 6.6: penerimaan bertahap, tolak melebihi sisa, stok naik & batal kembali, tutup sisa wajib alasan', () => {
    expect(parseNonNegativeQtyInput('0').value).toBe(0)
    expect(parseNonNegativeQtyInput('2,5').value).toBe(2.5)
    expect(parseNonNegativeQtyInput('-1').valid).toBe(false)
    expect(parseNonNegativeQtyInput('abc').valid).toBe(false)

    // Buat PR -> Penawaran -> Setujui -> Terbitkan PO baru untuk BRG-02 (stok awal 9)
    const itemBefore = getDemoProcurement(DEMO_BUSINESS_WS_ID).items.find(
      (it) => it.id === 'BRG-02',
    )!
    expect(itemBefore.stock).toBe(9)

    const prId = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-02',
      qty: 10,
      date: '2026-12-11',
      need_date: '2026-12-16',
      requester: 'Agus',
      approver: 'Rina',
    })
    const cur = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const pr = cur.prs.find((p) => p.id === prId)!
    const draft = buildQuoteComparisonRows(
      pr,
      cur.vendors,
      cur.vendorPrices,
      cur.quotes,
    )
    const check = validateQuoteSelection(pr.qty, draft, '', false)
    demoSaveQuotes(prId, check.payload, null)
    demoDecidePr(prId, 'approved')
    const poId = demoIssuePo(prId, {
      date: '2026-12-11',
      eta_date: '2026-12-14',
    })

    // Tutup sisa ditolak bila belum ada penerimaan
    expect(() => demoClosePoShort(poId, 'Belum datang')).toThrow(
      /Belum ada barang yang diterima/i,
    )

    // Penerimaan tahap 1: diterima 6, ditolak 1 -> stok naik 9 -> 15
    const grn1 = demoCreateGrn(poId, {
      date: '2026-12-12',
      qty_received: 6,
      qty_rejected: 1,
      note: 'Tahap 1',
    })
    let after1 = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(after1.items.find((it) => it.id === 'BRG-02')?.stock).toBe(15)
    expect(after1.stockLedger[after1.stockLedger.length - 1].delta).toBe(6)

    // Tolak melebihi sisa (sisa 4, coba terima 5)
    const po1 = after1.pos.find((p) => p.id === poId)!
    expect(
      validateGrnInput(po1, after1.grns, after1.vendorPayments, {
        date: '2026-12-13',
        qty_received: 5,
        qty_rejected: 0,
      }).valid,
    ).toBe(false)
    expect(() =>
      demoCreateGrn(poId, {
        date: '2026-12-13',
        qty_received: 5,
        qty_rejected: 0,
      }),
    ).toThrow(/Melebihi sisa pesanan/i)

    // Batal GRN tanpa alasan ditolak; dengan alasan mengembalikan stok 15 -> 9
    expect(() => demoVoidGrn(grn1, '   ')).toThrow(/Alasan pembatalan/i)
    demoVoidGrn(grn1, 'Salah input')
    after1 = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(after1.items.find((it) => it.id === 'BRG-02')?.stock).toBe(9)
    expect(after1.stockLedger[after1.stockLedger.length - 1].delta).toBe(-6)

    // Terima ulang 7, lalu tutup sisa (wajib alasan) -> tidak bisa terima lagi & tidak bisa batal GRN
    const grn2 = demoCreateGrn(poId, {
      date: '2026-12-13',
      qty_received: 7,
      qty_rejected: 0,
    })
    expect(() => demoClosePoShort(poId, '  ')).toThrow(/Alasan tutup sisa/i)
    demoClosePoShort(poId, 'Stok pabrik habis')
    const afterClose = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const closedPo = afterClose.pos.find((p) => p.id === poId)!
    expect(closedPo.closed_short).toBe(true)
    expect(canVoidGrn(closedPo, afterClose.vendorPayments).allowed).toBe(false)
    expect(() => demoVoidGrn(grn2, 'Coba batal')).toThrow(/sisa PO ditutup/i)
    expect(() =>
      demoCreateGrn(poId, {
        date: '2026-12-14',
        qty_received: 1,
        qty_rejected: 0,
      }),
    ).toThrow(/sudah ditutup/i)
  })

  it('Aturan 6.7: tagihan ditolak sebelum barang lengkap/tutup sisa, evaluasi selisih + ongkir sekali per PO, minta revisi & setujui selisih', () => {
    const proc0 = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    // PO-2026-014 masih terima 9/10 & belum tutup sisa -> tagihan baru ditolak jika belum ada inv,
    // uji pada PO baru dengan ongkir 50.000
    const prId = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-03',
      qty: 10,
      date: '2026-12-11',
      need_date: '2026-12-16',
      requester: 'Agus',
      approver: 'Rina',
    })
    const pr = getDemoProcurement(DEMO_BUSINESS_WS_ID).prs.find(
      (p) => p.id === prId,
    )!
    const draft = buildQuoteComparisonRows(
      pr,
      proc0.vendors,
      proc0.vendorPrices,
      proc0.quotes,
    )
    const check = validateQuoteSelection(pr.qty, draft, '', false)
    demoSaveQuotes(prId, check.payload, null) // V-04: 70.000 x 10 + 20.000 = 720.000
    demoDecidePr(prId, 'approved')
    const poId = demoIssuePo(prId, {
      date: '2026-12-11',
      eta_date: '2026-12-14',
    })

    // Terima sebagian 6/10 -> tagihan ditolak sebelum lengkap/tutup sisa
    demoCreateGrn(poId, {
      date: '2026-12-12',
      qty_received: 6,
      qty_rejected: 0,
    })
    expect(() =>
      demoSaveVendorInvoice(poId, {
        invoice_number: 'INV-PREMATUR',
        date: '2026-12-12',
        qty_billed: 6,
        unit_price: 70000,
        shipping: 20000,
      }),
    ).toThrow(/Terima sisa pesanan atau tutup sisa PO/i)

    // Terima sisa 4/10 -> lengkap 10/10
    demoCreateGrn(poId, {
      date: '2026-12-13',
      qty_received: 4,
      qty_rejected: 0,
    })

    // Catat tagihan dengan selisih ongkir (ongkir 30.000 vs PO 20.000 -> total 730.000 vs 720.000)
    const invId = demoSaveVendorInvoice(poId, {
      invoice_number: 'INV-DIFF-01',
      date: '2026-12-13',
      qty_billed: 10,
      unit_price: 70000,
      shipping: 30000,
    })
    let proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    let po = proc.pos.find((p) => p.id === poId)!
    let inv = proc.vendorInvoices.find((v) => v.id === invId)!
    let eval1 = evaluateVendorInvoiceMatch(po, 10, inv)
    expect(eval1.matchOk).toBe(false)
    expect(eval1.diff).toBe(10000)
    expect(eval1.matchStatus).toBe('Bermasalah')

    // Bayar ditolak saat tagihan bermasalah
    expect(() =>
      demoPayVendorInvoice(poId, {
        date: '2026-12-13',
        payment_method: 'transfer',
      }),
    ).toThrow(/belum cocok/i)

    // Minta revisi -> masih tertahan, tetapi sekarang boleh catat ulang tagihan yang benar
    expect(() =>
      demoResolveVendorInvoice(invId, 'revision_requested', ''),
    ).toThrow(/Alasan/i)
    demoResolveVendorInvoice(
      invId,
      'revision_requested',
      'Ongkir harus sesuai PO Rp20.000',
    )
    proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    inv = proc.vendorInvoices.find((v) => v.id === invId)!
    expect(
      canRecordVendorInvoice(po, proc.grns, inv, null).allowed,
    ).toBe(true)

    // Setujui selisih juga membuka kunci bayar (uji pada PO-DEMO-05 dari seed yang punya selisih +Rp40.000)
    const seedInv05 = proc.vendorInvoices.find(
      (v) => v.po_id === 'PO-DEMO-05',
    )!
    demoResolveVendorInvoice(
      seedInv05.id,
      'approved_variance',
      'Kenaikan harga disetujui',
    )
    const po05 = getDemoProcurement(DEMO_BUSINESS_WS_ID).pos.find(
      (p) => p.id === 'PO-DEMO-05',
    )!
    const inv05After = getDemoProcurement(
      DEMO_BUSINESS_WS_ID,
    ).vendorInvoices.find((v) => v.id === seedInv05.id)!
    const eval05 = evaluateVendorInvoiceMatch(po05, 8, inv05After)
    expect(eval05.matchOk).toBe(true)
    expect(eval05.payableAmount).toBe(920000)
  })

  it('Aturan 6.8 & 6.10: bayar membuat tepat 1 transaksi pengeluaran, klik 2x idempoten, batal transaksi atau bayar membuka bayar ulang', () => {
    const txBefore = getDemoTransactions(DEMO_BUSINESS_WS_ID).length
    // PO-DEMO-06 siap dibayar (4 unit Sprayer x 520.000 = 2.080.000, kategori b-alat)
    const pay1 = demoPayVendorInvoice('PO-DEMO-06', {
      date: '2026-12-13',
      payment_method: 'transfer',
      note: 'TRX-001',
    })
    const pay2 = demoPayVendorInvoice('PO-DEMO-06', {
      date: '2026-12-13',
      payment_method: 'transfer',
      note: 'TRX-001',
    })
    expect(pay1).toBe(pay2)

    const txAfter = getDemoTransactions(DEMO_BUSINESS_WS_ID)
    expect(txAfter.length).toBe(txBefore + 1)
    const paymentObj = getDemoProcurement(
      DEMO_BUSINESS_WS_ID,
    ).vendorPayments.find((p) => p.id === pay1)!
    const linkedTx = txAfter.find((t) => t.id === paymentObj.transaction_id)!
    expect(linkedTx.type).toBe('expense')
    expect(linkedTx.amount).toBe(2080000)
    expect(linkedTx.category_id).toBe('b-alat')

    // Aturan 6.10: batalkan transaksi pengeluaran -> pembayaran PO ikut batal & PO kembali siap dibayar di Tab 6
    demoVoidTransaction(linkedTx.id, 'Salah transfer')
    const procAfterVoidTx = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(
      procAfterVoidTx.vendorPayments.find((p) => p.id === pay1)?.voided_at,
    ).toBeTruthy()
    const stagesAfterVoidTx = buildStageRows(
      procAfterVoidTx.prs,
      procAfterVoidTx.quotes,
      procAfterVoidTx.pos,
      procAfterVoidTx.items,
      procAfterVoidTx.grns,
      procAfterVoidTx.vendorInvoices,
      procAfterVoidTx.vendorPayments,
    )
    expect(
      stagesAfterVoidTx[6].some(
        (r) => r.poId === 'PO-DEMO-06' && r.actionKind === 'pay',
      ),
    ).toBe(true)

    // Bayar ulang -> lalu batalkan dari sisi pembayaran -> transaksi pasangan ikut batal
    const pay3 = demoPayVendorInvoice('PO-DEMO-06', {
      date: '2026-12-14',
      payment_method: 'cash',
    })
    const pay3Obj = getDemoProcurement(
      DEMO_BUSINESS_WS_ID,
    ).vendorPayments.find((p) => p.id === pay3)!
    demoVoidVendorPayment(pay3, 'Ubah metode bayar')
    const txVoided = getDemoTransactions(DEMO_BUSINESS_WS_ID).find(
      (t) => t.id === pay3Obj.transaction_id,
    )!
    expect(txVoided.voided_at).toBeTruthy()
    expect(
      canClosePoShort(
        getDemoProcurement(DEMO_BUSINESS_WS_ID).pos.find(
          (p) => p.id === 'PO-DEMO-06',
        )!,
        getDemoProcurement(DEMO_BUSINESS_WS_ID).grns,
      ).allowed,
    ).toBe(false)
  })
})

describe('ringkasan pengadaan Fase 5 & atur pagu (Aturan 6.4)', () => {
  beforeEach(() => {
    resetDemoStore()
  })

  it('menghitung metrik ringkasan seed demo dan ketepatan kirim vendor', () => {
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const budgetYear = Number(todayISO().slice(0, 4))
    const m = calcProcurementMetrics({
      vendors: proc.vendors,
      items: proc.items,
      pos: proc.pos,
      grns: proc.grns,
      vendorInvoices: proc.vendorInvoices,
      vendorPayments: proc.vendorPayments,
      budgets: proc.budgets,
      budgetYear,
    })

    // 2.565.000 (PO-07) + USD 310 x kurs bayar 16.310 = 5.056.100 (PO-08)
    expect(m.totalPaid).toBe(7621100)
    expect(m.totalGrns).toBe(6)
    expect(m.onTimeGrns).toBe(6)
    expect(m.onTimePct).toBe(100)
    // Open commitment = 800.000 (PO-02) + 3.350.000 (PO-03) + 720.000 (PO-04) + 880.000 (PO-05) + 2.080.000 (PO-06)
    expect(m.openCommitment).toBe(7830000)
    expect(m.totalBudget).toBe(17500000)

    const v1OnTime = calcVendorOnTime('V-01', proc.pos, proc.grns)
    expect(v1OnTime).toEqual({ totalGrns: 2, onTimeGrns: 2, pct: 100 })
    const v3OnTime = calcVendorOnTime('V-03', proc.pos, proc.grns)
    expect(v3OnTime).toEqual({ totalGrns: 0, onTimeGrns: 0, pct: null })

    const pupukBudget = m.budgetRows.find((b) => b.category === 'Pupuk & Bibit')!
    expect(pupukBudget.paid).toBe(2565000)
    expect(pupukBudget.committed).toBe(4070000)
    expect(pupukBudget.used).toBe(6635000)
    expect(pupukBudget.overBudget).toBe(true)
  })

  it('angka hemat & komitmen memasukkan ongkir sekali per PO, serta pagu bisa diubah lewat demoUpsertProcurementBudget', () => {
    const baseProc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const budgetYear = Number(todayISO().slice(0, 4))
    const base = calcProcurementMetrics({
      vendors: baseProc.vendors,
      items: baseProc.items,
      pos: baseProc.pos,
      grns: baseProc.grns,
      vendorInvoices: baseProc.vendorInvoices,
      vendorPayments: baseProc.vendorPayments,
      budgets: baseProc.budgets,
      budgetYear,
    })

    const vId = demoCreateVendor(DEMO_BUSINESS_WS_ID, {
      name: 'Vendor Ongkir Uji',
      payment_term: 'Net 14',
    })
    const itemId = demoCreateItem(DEMO_BUSINESS_WS_ID, {
      name: 'Kapur Dolomit',
      category_name: 'Pupuk & Bibit',
      expense_category_id: 'b-pupuk',
      unit: 'sak',
      ref_price: 100000,
      stock: 0,
    })
    const today = todayISO()
    const prId = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: itemId,
      qty: 5,
      date: today,
      need_date: today,
      requester: 'Staf Gudang',
      approver: 'Manajer',
    })
    demoSaveQuotes(
      prId,
      [
        {
          vendor_id: vId,
          unit_price: 90000,
          shipping: 75000,
          lead_days: 2,
          payment_term: 'Net 14',
          source_date: today,
          is_modified: true,
          is_chosen: true,
        },
      ],
      null,
    )
    demoDecidePr(prId, 'approved', 'Penawaran tunggal uji pagu')
    // PO terbuka: 5 x 90.000 + ongkir 75.000 = 525.000 vs acuan 500.000 -> hemat = -25.000
    const poId = demoIssuePo(prId, {
      date: today,
      eta_date: today,
    })

    // Ubah pagu Alat Pertanian menjadi 2.500.000 (< komitmen 2.880.000 + dibayar 5.056.100 -> overBudget)
    expect(() =>
      demoUpsertProcurementBudget(DEMO_BUSINESS_WS_ID, {
        category_name: '   ',
        budget_amount: 1000000,
      }),
    ).toThrow(/wajib diisi/i)
    expect(() =>
      demoUpsertProcurementBudget(DEMO_BUSINESS_WS_ID, {
        category_name: 'Pupuk & Bibit',
        budget_amount: -5000,
      }),
    ).toThrow(/tidak boleh negatif/i)
    demoUpsertProcurementBudget(DEMO_BUSINESS_WS_ID, {
      category_name: 'Alat Pertanian',
      budget_amount: 2500000,
    })

    // Terima telat (date > eta) -> ketepatan kirim turun
    demoCreateGrn(poId, {
      date: '2099-12-31',
      qty_received: 5,
      qty_rejected: 0,
    })

    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const m = calcProcurementMetrics({
      vendors: proc.vendors,
      items: proc.items,
      pos: proc.pos,
      grns: proc.grns,
      vendorInvoices: proc.vendorInvoices,
      vendorPayments: proc.vendorPayments,
      budgets: proc.budgets,
      budgetYear,
    })

    // Hemat berkurang 25.000 karena ongkir 75.000 > potongan harga 50.000
    expect(m.totalSavings).toBe(base.totalSavings - 25000)
    // Open commitment bertambah 525.000 (termasuk ongkir 75.000)
    expect(m.openCommitment).toBe(base.openCommitment + 525000)
    // On time turun karena 1 GRN tambahan terlambat
    expect(m.onTimeGrns).toBe(base.onTimeGrns)
    expect(m.totalGrns).toBe(base.totalGrns + 1)
    expect(m.onTimePct).toBe(Math.round((base.onTimeGrns / (base.totalGrns + 1)) * 100))

    const alatBudget = m.budgetRows.find((b) => b.category === 'Alat Pertanian')!
    expect(alatBudget.budget).toBe(2500000)
    expect(alatBudget.used).toBe(7936100)
    expect(alatBudget.overBudget).toBe(true)
  })

  it('anggaran kategori hanya menghitung pemakaian & komitmen PO tahun berjalan sedangkan kartu lain tetap', () => {
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const currentYear = Number(todayISO().slice(0, 4))
    const prevYear = currentYear - 1
    const base = calcProcurementMetrics({
      vendors: proc.vendors,
      items: proc.items,
      pos: proc.pos,
      grns: proc.grns,
      vendorInvoices: proc.vendorInvoices,
      vendorPayments: proc.vendorPayments,
      budgets: proc.budgets,
      budgetYear: currentYear,
    })
    const refPrice = proc.items.find(
      (it) => it.id === proc.pos[0].item_id,
    )!.ref_price
    // Tambah 2 PO tahun sebelumnya di kategori barang proc.pos[0] ("Pupuk & Bibit"):
    // 1) PO tahun lalu sudah dibayar penuh Rp1.000.000
    // 2) PO tahun lalu belum dibayar / komitmen terbuka Rp400.000
    const oldPaidPo = {
      ...proc.pos[0],
      id: `PO-${prevYear}-901`,
      pr_id: `PR-${prevYear}-901`,
      date: `${prevYear}-11-10`,
      eta_date: `${prevYear}-11-15`,
      qty_ordered: 10,
      unit_price: 100000,
      shipping: 0,
      total_amount: 1000000,
      closed_short: false,
      voided_at: null,
    }
    const oldOpenPo = {
      ...proc.pos[0],
      id: `PO-${prevYear}-902`,
      pr_id: `PR-${prevYear}-902`,
      date: `${prevYear}-12-01`,
      eta_date: `${prevYear}-12-10`,
      qty_ordered: 5,
      unit_price: 80000,
      shipping: 0,
      total_amount: 400000,
      closed_short: false,
      voided_at: null,
    }
    const oldGrn = {
      ...proc.grns[0],
      id: `GRN-${prevYear}-901`,
      number: `GRN-${prevYear}-901`,
      po_id: oldPaidPo.id,
      date: `${prevYear}-11-14`,
      qty_received: 10,
      qty_rejected: 0,
      note: null,
      voided_at: null,
      void_reason: null,
    }
    const oldInv = {
      ...proc.vendorInvoices[0],
      id: `INV-${prevYear}-901`,
      po_id: oldPaidPo.id,
      invoice_number: 'INV-OLD-1',
      date: `${prevYear}-11-15`,
      qty_billed: 10,
      unit_price: 100000,
      shipping: 0,
      total_amount: 1000000,
      resolution: 'none' as const,
      resolution_reason: null,
      resolved_at: null,
      voided_at: null,
      void_reason: null,
    }
    const oldPay = {
      ...proc.vendorPayments[0],
      id: `PAY-${prevYear}-901`,
      number: `PAY-${prevYear}-901`,
      po_id: oldPaidPo.id,
      vendor_invoice_id: oldInv.id,
      transaction_id: null,
      date: `${prevYear}-11-20`,
      amount: 1000000,
      payment_method: 'transfer' as const,
      note: null,
      voided_at: null,
      void_reason: null,
    }

    const m = calcProcurementMetrics({
      vendors: proc.vendors,
      items: proc.items,
      pos: [...proc.pos, oldPaidPo, oldOpenPo],
      grns: [...proc.grns, oldGrn],
      vendorInvoices: [...proc.vendorInvoices, oldInv],
      vendorPayments: [...proc.vendorPayments, oldPay],
      budgets: proc.budgets,
      budgetYear: currentYear,
    })

    expect(m.budgetYear).toBe(currentYear)

    // Anggaran kategori tahun berjalan: PO tahun sebelumnya tidak ikut dihitung
    const basePupuk = base.budgetRows.find((b) => b.category === 'Pupuk & Bibit')!
    const pupukBudget = m.budgetRows.find((b) => b.category === 'Pupuk & Bibit')!
    expect(pupukBudget.paid).toBe(basePupuk.paid)
    expect(pupukBudget.committed).toBe(basePupuk.committed)
    expect(pupukBudget.used).toBe(basePupuk.used)

    // Kartu lain tetap menghitung seluruh PO (termasuk tahun sebelumnya)
    expect(m.totalPaid).toBe(base.totalPaid + 1000000)
    expect(m.openCommitment).toBe(base.openCommitment + 400000)
    expect(m.totalSavings).toBe(
      base.totalSavings + (refPrice * 10 - 1000000) + (refPrice * 5 - 400000),
    )
    const baseVendorSpend = base.vendorSpend.find(
      (v) => v.vendorId === oldPaidPo.vendor_id,
    )!
    const vSpend = m.vendorSpend.find((v) => v.vendorId === oldPaidPo.vendor_id)!
    expect(vSpend.paidAmount).toBe(baseVendorSpend.paidAmount + 1000000)
    expect(vSpend.committedAmount).toBe(
      baseVendorSpend.committedAmount + 400000,
    )
  })
})

describe('barang keluar, stok opname, stok minimum, dan pembatalan (Migrasi 07)', () => {
  beforeEach(() => {
    resetDemoStore()
  })

  it('memvalidasi helper murni stok keluar, opname, stok minimum, dan saran pesan ulang', () => {
    const item = {
      stock: 5,
      min_stock: 8,
      unit: 'sak',
      archived_at: null,
    }
    expect(isItemLowStock(item)).toBe(true)
    expect(isItemLowStock({ stock: 0, min_stock: 0, archived_at: null })).toBe(
      false,
    )
    expect(
      isItemLowStock({ stock: 2, min_stock: 5, archived_at: '2026-12-10' }),
    ).toBe(false)
    expect(getSuggestedReorderQty(item)).toBe(11)
    expect(
      isItemLowStock({
        stock: item.stock + getSuggestedReorderQty(item),
        min_stock: item.min_stock,
        archived_at: null,
      }),
    ).toBe(false)
    expect(getSuggestedReorderQty({ stock: 4, min_stock: 4 })).toBe(4)
    expect(getSuggestedReorderQty({ stock: 2.5, min_stock: 3.5 })).toBe(5)
    expect(
      isItemLowStock({
        stock: 2.5 + getSuggestedReorderQty({ stock: 2.5, min_stock: 3.5 }),
        min_stock: 3.5,
        archived_at: null,
      }),
    ).toBe(false)

    expect(
      validateStockOutInput(item, {
        date: '2026-12-14',
        qty: 0,
        reason_code: 'usage',
      }).valid,
    ).toBe(false)
    expect(
      validateStockOutInput(item, {
        date: '2026-12-14',
        qty: 6,
        reason_code: 'damaged',
      }).valid,
    ).toBe(false)
    expect(
      validateStockOutInput(item, {
        date: '2026-12-14',
        qty: 5,
        reason_code: 'sale',
      }),
    ).toEqual({ valid: true, error: null, stockAfter: 0 })

    expect(
      validateStockOpnameInput(item, {
        date: '2026-12-14',
        physical_stock: -1,
      }).valid,
    ).toBe(false)
    expect(
      validateStockOpnameInput(item, {
        date: '2026-12-14',
        physical_stock: 0,
      }),
    ).toEqual({ valid: true, error: null, delta: -5 })

    expect(
      canVoidStockMovement({ delta: 4, voided_at: null }, 2, 'sak').allowed,
    ).toBe(false)
    expect(
      canVoidStockMovement({ delta: -3, voided_at: null }, 2, 'sak'),
    ).toEqual({ allowed: true, error: null, stockAfter: 5 })
  })

  it('mencatat barang keluar, opname, stok minimum, pembatalan tanpa hapus riwayat, dan tidak menyentuh transaksi maupun Nota', () => {
    const today = todayISO()
    const yyyy = today.slice(0, 4)
    const txBefore = getDemoTransactions(DEMO_BUSINESS_WS_ID)
    const receiptsBefore = getDemoReceipts(DEMO_BUSINESS_WS_ID)
    const balanceBefore = summarizeRangeBalance(
      txBefore,
      {},
      `${Number(yyyy) - 1}-01-01`,
      `${yyyy}-12-31`,
    ).closing

    // Cek seed awal stok minimum: BRG-02 (9 <= 12), BRG-04 (8 <= 10), BRG-05 (3 <= 5) perlu pesan ulang
    const seedProc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const lowSeedIds = getLowStockItems(seedProc.items).map((i) => i.id)
    expect(lowSeedIds).toContain('BRG-02')
    expect(lowSeedIds).toContain('BRG-04')
    expect(lowSeedIds).toContain('BRG-05')
    expect(lowSeedIds).not.toContain('BRG-01')

    // Atur stok minimum BRG-01 jadi 12; stok 14 -> belum perlu pesan ulang
    demoSetItemMinStock('BRG-01', 12)
    expect(
      isItemLowStock(
        getDemoProcurement(DEMO_BUSINESS_WS_ID).items.find(
          (i) => i.id === 'BRG-01',
        )!,
      ),
    ).toBe(false)

    const movBefore = seedProc.stockMovements.length

    // Barang keluar (usage, sale, damaged) & tolak bila stok minus
    const out1 = demoCreateStockOut(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      date: today,
      qty: 4,
      reason_code: 'usage',
      note: 'Pemupukan blok A',
    })
    const out2 = demoCreateStockOut(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      date: today,
      qty: 2,
      reason_code: 'sale',
    })
    expect(() =>
      demoCreateStockOut(DEMO_BUSINESS_WS_ID, {
        item_id: 'BRG-01',
        date: today,
        qty: 9,
        reason_code: 'damaged',
      }),
    ).toThrow(/Stok tidak mencukupi/i)

    // Stok BRG-01 sekarang 14 - 4 - 2 = 8 <= min 12 -> badge "Perlu pesan ulang" muncul
    let proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const brg01AfterOut = proc.items.find((i) => i.id === 'BRG-01')!
    expect(brg01AfterOut.stock).toBe(8)
    expect(isItemLowStock(brg01AfterOut)).toBe(true)

    // Stok opname negatif, 0, dan positif
    const opn1 = demoCreateStockOpname(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      date: today,
      physical_stock: 6,
      note: 'Selisih karung bocor',
    })
    demoCreateStockOpname(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      date: today,
      physical_stock: 6,
      note: 'Cek ulang sesuai',
    })
    const opnPos = demoCreateStockOpname(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      date: today,
      physical_stock: 11,
      note: 'Temuan karung di gudang selatan',
    })

    proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(proc.items.find((i) => i.id === 'BRG-01')?.stock).toBe(11)
    expect(proc.stockMovements.length).toBe(movBefore + 5)
    expect(
      proc.stockMovements.find((m) => m.id === opn1)?.delta,
    ).toBe(-2)
    expect(
      proc.stockMovements.find((m) => m.id === opnPos)?.delta,
    ).toBe(5)
    expect(
      proc.stockLedger.some(
        (l) => l.ref_type === 'stock_out' && l.delta === -4,
      ),
    ).toBe(true)
    expect(
      proc.stockLedger.some(
        (l) => l.ref_type === 'stock_opname' && l.delta === 5,
      ),
    ).toBe(true)

    // Batalkan out2 (wajib alasan, riwayat tidak dihapus, panggilan 2x idempoten)
    expect(() => demoVoidStockMovement(out2, '  ')).toThrow(/Alasan pembatalan/i)
    const ledgerCountBeforeVoid = proc.stockLedger.length
    demoVoidStockMovement(out2, 'Salah input jumlah penjualan')
    demoVoidStockMovement(out2, 'Idempoten')

    proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(proc.items.find((i) => i.id === 'BRG-01')?.stock).toBe(13)
    expect(proc.stockMovements.length).toBe(movBefore + 5) // Riwayat tidak dihapus
    expect(proc.stockMovements.find((m) => m.id === out2)?.voided_at).toBeTruthy()
    expect(proc.stockLedger.length).toBe(ledgerCountBeforeVoid + 1)

    // Uji batal opname positif ditolak bila stok tidak cukup (akan jadi minus)
    demoCreateStockOut(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      date: today,
      qty: 10,
      reason_code: 'damaged',
    }) // stok = 3
    expect(() => demoVoidStockMovement(opnPos, 'Coba batal')).toThrow(/minus/i)

    // Update barang min_stock ke 0 via demoUpdateItem -> tidak lagi dipantau
    demoUpdateItem('BRG-01', {
      name: brg01AfterOut.name,
      category_name: brg01AfterOut.category_name,
      expense_category_id: brg01AfterOut.expense_category_id,
      unit: brg01AfterOut.unit,
      ref_price: brg01AfterOut.ref_price,
      min_stock: 0,
    })
    expect(
      isItemLowStock(
        getDemoProcurement(DEMO_BUSINESS_WS_ID).items.find(
          (i) => i.id === 'BRG-01',
        )!,
      ),
    ).toBe(false)

    // Tidak menyentuh transaksi uang, saldo, ataupun Nota
    const txAfter = getDemoTransactions(DEMO_BUSINESS_WS_ID)
    const receiptsAfter = getDemoReceipts(DEMO_BUSINESS_WS_ID)
    expect(txAfter.length).toBe(txBefore.length)
    expect(receiptsAfter.length).toBe(receiptsBefore.length)
    expect(
      summarizeRangeBalance(
        txAfter,
        {},
        `${Number(yyyy) - 1}-01-01`,
        `${yyyy}-12-31`,
      ).closing,
    ).toBe(balanceBefore)
    expect(out1).toBeTruthy()
  })
})

describe('data demo dinamis Kediri: lintas tanggal & konsistensi penuh', () => {
  it('untuk tanggal hari ini kapan pun, bulan berjalan kedua buku berisi transaksi & tiap tahap pengadaan punya data', () => {
    const sampleDates = [
      '2025-01-01',
      '2026-02-28',
      '2026-06-15',
      '2027-01-01',
      '2028-12-31',
    ]
    for (const d of sampleDates) {
      resetDemoStore(d)
      const curMonth = d.slice(0, 7)

      for (const wsId of [DEMO_PERSONAL_WS_ID, DEMO_BUSINESS_WS_ID]) {
        const txs = getDemoTransactions(wsId).filter((t) => !t.voided_at)
        const curTxs = txs.filter((t) => t.date.startsWith(curMonth))
        expect(curTxs.some((t) => t.type === 'income')).toBe(true)
        expect(curTxs.some((t) => t.type === 'expense')).toBe(true)
        // Tidak ada tanggal transaksi yang melewati hari ini
        expect(txs.every((t) => t.date <= d)).toBe(true)
      }

      const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
      const stages = buildStageRows(
        proc.prs,
        proc.quotes,
        proc.pos,
        proc.items,
        proc.grns,
        proc.vendorInvoices,
        proc.vendorPayments,
      )
      for (const tab of [1, 2, 3, 4, 5, 6] as const) {
        expect(stages[tab].length).toBeGreaterThanOrEqual(1)
      }
      // Setiap status & cabang tahap pengadaan tersedia
      expect(stages[1].some((r) => r.status === 'Perlu tindakan')).toBe(true) // perlu penawaran
      expect(stages[2].some((r) => r.status === 'Menunggu')).toBe(true) // menunggu persetujuan
      expect(stages[2].some((r) => r.status === 'Bermasalah')).toBe(true) // ditolak
      expect(stages[3].some((r) => r.actionKind === 'create-po')).toBe(true) // perlu PO
      expect(stages[3].some((r) => Boolean(r.voided))).toBe(true) // PO batal
      expect(
        stages[4].some((r) => r.actionKind === 'create-grn' && !r.canClose),
      ).toBe(true) // perlu diterima
      expect(stages[4].some((r) => r.canClose)).toBe(true) // terima sebagian
      expect(proc.grns.some((g) => !g.voided_at && g.qty_rejected > 0)).toBe(
        true,
      ) // ada barang ditolak
      expect(proc.pos.some((p) => Boolean(p.closed_short))).toBe(true) // sisa ditutup
      expect(stages[5].some((r) => r.actionKind === 'create-vinv')).toBe(
        true,
      ) // perlu tagihan
      expect(stages[5].some((r) => r.status === 'Bermasalah')).toBe(true) // tagihan selisih
      expect(stages[6].some((r) => r.actionKind === 'pay')).toBe(true) // siap dibayar
      expect(stages[6].some((r) => r.status === 'Selesai')).toBe(true) // lunas
    }
  })

  it('konsisten di Pribadi & Bisnis (Kediri tanpa Subang/CV): nota, transaksi, pagu, stok & riwayatnya cocok 100%', () => {
    resetDemoStore()
    const today = todayISO()
    const bizWs = getDemoWorkspaces().find((w) => w.id === DEMO_BUSINESS_WS_ID)!
    expect(bizWs.name).toBe('PT Tani Makmur Sejahtera')
    expect(bizWs.address).toContain('Kediri')

    // Cek 0 sebutan Subang maupun kata CV pada seluruh isi data demo
    const serialized = JSON.stringify({
      workspaces: getDemoWorkspaces(),
      categories: [
        ...getDemoCategories(DEMO_PERSONAL_WS_ID),
        ...getDemoCategories(DEMO_BUSINESS_WS_ID),
      ],
      transactions: [
        ...getDemoTransactions(DEMO_PERSONAL_WS_ID),
        ...getDemoTransactions(DEMO_BUSINESS_WS_ID),
      ],
      receipts: getDemoReceipts(DEMO_BUSINESS_WS_ID),
      procurement: getDemoProcurement(DEMO_BUSINESS_WS_ID),
    })
    expect(serialized).not.toMatch(/Subang/i)
    expect(serialized).not.toMatch(/\bCV\b/i)

    // Pribadi: seluruh kategori terpakai, punya saldo awal, 1 transaksi batal, 1 kategori arsip
    const pCats = getDemoCategories(DEMO_PERSONAL_WS_ID)
    const pTxs = getDemoTransactions(DEMO_PERSONAL_WS_ID)
    expect(pCats.filter((c) => Boolean(c.archived_at))).toHaveLength(1)
    expect(pTxs.filter((t) => Boolean(t.voided_at))).toHaveLength(1)
    const usedCatIds = new Set(
      pTxs.filter((t) => !t.voided_at).map((t) => t.category_id),
    )
    for (const c of pCats) {
      expect(usedCatIds.has(c.id)).toBe(true)
    }
    expect(Object.keys(getDemoOpenings(DEMO_PERSONAL_WS_ID)).length).toBeGreaterThan(0)

    // Bisnis: kelengkapan nota & invoice + cocok dengan transaksi
    const bTxs = getDemoTransactions(DEMO_BUSINESS_WS_ID)
    const txById = new Map(bTxs.map((t) => [t.id, t]))
    const recs = getDemoReceipts(DEMO_BUSINESS_WS_ID)
    expect(recs.some((r) => r.doc_type === 'receipt' && r.status === 'paid' && !r.voided_at)).toBe(true)
    expect(recs.some((r) => r.doc_type === 'receipt' && r.status === 'unpaid' && !r.voided_at)).toBe(true)
    expect(recs.some((r) => r.doc_type === 'invoice' && r.status === 'paid' && !r.voided_at)).toBe(true)
    expect(recs.some((r) => r.doc_type === 'invoice' && r.status === 'unpaid' && !r.voided_at)).toBe(true)
    expect(recs.some((r) => Boolean(r.voided_at))).toBe(true)
    expect(
      recs.some(
        (r) =>
          !r.voided_at &&
          r.payment_method === 'cash' &&
          r.cash_received != null &&
          r.cash_received >
            calculateReceiptTotals(r.items, r.discount, r.tax_rate, r.doc_type)
              .total,
      ),
    ).toBe(true)

    for (const r of recs) {
      const total = calculateReceiptTotals(
        r.items,
        r.discount,
        r.tax_rate,
        r.doc_type,
      ).total
      if (r.voided_at) {
        if (r.transaction_id) {
          expect(txById.get(r.transaction_id)?.voided_at).toBeTruthy()
        }
      } else if (r.status === 'paid') {
        const pairedTx = r.transaction_id ? txById.get(r.transaction_id) : null
        expect(pairedTx).toBeTruthy()
        expect(pairedTx!.voided_at).toBeNull()
        expect(pairedTx!.type).toBe('income')
        expect(pairedTx!.amount).toBe(total)
        expect(pairedTx!.date).toBe(r.date)
      } else {
        expect(r.transaction_id).toBeNull()
      }
    }

    // Pengadaan: vendor arsip, barang arsip, barang keluar, opname, low stock, pagu terlampaui, bayar PO cocok tx
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(proc.vendors.some((v) => Boolean(v.archived_at))).toBe(true)
    expect(proc.items.some((i) => Boolean(i.archived_at))).toBe(true)
    expect(proc.stockMovements.some((m) => m.movement_type === 'out' && !m.voided_at)).toBe(true)
    expect(proc.stockMovements.some((m) => m.movement_type === 'out' && Boolean(m.voided_at))).toBe(true)
    expect(proc.stockMovements.some((m) => m.movement_type === 'opname')).toBe(true)
    expect(getLowStockItems(proc.items).length).toBeGreaterThanOrEqual(2)

    const metrics = calcProcurementMetrics({
      vendors: proc.vendors,
      items: proc.items,
      pos: proc.pos,
      grns: proc.grns,
      vendorInvoices: proc.vendorInvoices,
      vendorPayments: proc.vendorPayments,
      budgets: proc.budgets,
      budgetYear: Number(today.slice(0, 4)),
    })
    expect(metrics.budgetRows.some((b) => b.overBudget)).toBe(true)

    for (const pay of proc.vendorPayments.filter((p) => !p.voided_at)) {
      const pairedTx = pay.transaction_id ? txById.get(pay.transaction_id) : null
      expect(pairedTx).toBeTruthy()
      expect(pairedTx!.voided_at).toBeNull()
      expect(pairedTx!.type).toBe('expense')
      expect(pairedTx!.amount).toBe(pay.amount)
      expect(pairedTx!.date).toBe(pay.date)
    }

    // Konsistensi stok setiap barang terhadap stockLedger
    for (const it of proc.items) {
      const entries = proc.stockLedger.filter((l) => l.item_id === it.id)
      expect(entries.length).toBeGreaterThan(0)
      let running = 0
      for (const e of entries) {
        expect(e.stock_before).toBe(running)
        expect(e.stock_after).toBe(
          Math.round((e.stock_before + e.delta) * 100) / 100,
        )
        expect(e.stock_after).toBeGreaterThanOrEqual(0)
        running = e.stock_after
      }
      expect(it.stock).toBe(running)
    }
  })
})

describe('kontrol pengadaan (Migrasi 08)', () => {
  beforeEach(() => {
    resetDemoStore()
  })

  it('menolak peminta dan penyetuju yang sama (abaikan kapital & spasi)', () => {
    expect(normalizePersonName('  Pak   Agus ')).toBe('pakagus')
    expect(isSamePersonName('Budi Santoso', 'budi   santoso')).toBe(true)
    expect(isSamePersonName('Pak Agus', 'Budi Santoso')).toBe(false)

    const today = todayISO()
    expect(() =>
      demoCreatePr(DEMO_BUSINESS_WS_ID, {
        item_id: 'BRG-01',
        qty: 2,
        date: today,
        need_date: today,
        requester: 'Rina Kartika',
        approver: '  rina   kartika ',
      }),
    ).toThrow(/tidak boleh orang yang sama/i)

    const prId = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      qty: 2,
      date: today,
      need_date: today,
      requester: 'Pak Agus',
      approver: 'Rina Kartika',
    })
    expect(prId).toBeTruthy()
  })

  it('menyetujui penawaran < 2 vendor wajib isi alasan & menyimpan approval_note', () => {
    const today = todayISO()
    const prSingle = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      qty: 3,
      date: today,
      need_date: today,
      requester: 'Pak Agus',
      approver: 'Budi Santoso',
    })
    demoSaveQuotes(
      prSingle,
      [
        {
          vendor_id: 'V-01',
          unit_price: 295000,
          shipping: 0,
          lead_days: 2,
          payment_term: 'Net 14',
          source_date: today,
          is_modified: true,
          is_chosen: true,
        },
      ],
      null,
    )

    const procMid = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const prObj = procMid.prs.find((p) => p.id === prSingle)!
    expect(validatePrDecision(prObj, procMid.quotes, 'approved', null)).toMatchObject({
      valid: false,
      requiresReason: true,
    })
    expect(() => demoDecidePr(prSingle, 'approved', '   ')).toThrow(
      /wajib diisi/i,
    )

    // Tolak dengan < 2 vendor tetap boleh tanpa alasan
    const prReject = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      qty: 2,
      date: today,
      need_date: today,
      requester: 'Pak Agus',
      approver: 'Budi Santoso',
    })
    demoSaveQuotes(
      prReject,
      [
        {
          vendor_id: 'V-01',
          unit_price: 295000,
          shipping: 0,
          lead_days: 2,
          payment_term: 'Net 14',
          source_date: today,
          is_modified: true,
          is_chosen: true,
        },
      ],
      null,
    )
    expect(() => demoDecidePr(prReject, 'rejected', null)).not.toThrow()

    // Setujui 1 vendor dengan alasan -> tersimpan di approval_note
    demoDecidePr(prSingle, 'approved', 'Vendor tunggal yang siap kirim hari ini')
    const procAfter = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(
      procAfter.prs.find((p) => p.id === prSingle)?.approval_note,
    ).toBe('Vendor tunggal yang siap kirim hari ini')

    // Penawaran >= 2 vendor boleh disetujui tanpa alasan tambahan
    const prDual = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: 'BRG-01',
      qty: 4,
      date: today,
      need_date: today,
      requester: 'Pak Agus',
      approver: 'Budi Santoso',
    })
    demoSaveQuotes(
      prDual,
      [
        {
          vendor_id: 'V-01',
          unit_price: 290000,
          shipping: 0,
          lead_days: 2,
          payment_term: 'Net 14',
          source_date: today,
          is_modified: true,
          is_chosen: true,
        },
        {
          vendor_id: 'V-02',
          unit_price: 300000,
          shipping: 0,
          lead_days: 3,
          payment_term: 'Net 7',
          source_date: today,
          is_modified: true,
          is_chosen: false,
        },
      ],
      null,
    )
    expect(() => demoDecidePr(prDual, 'approved', null)).not.toThrow()
  })

  it('menolak nomor tagihan sama dari vendor yang sama (kecuali batal), mengizinkan vendor berbeda & revisi PO sama', () => {
    const today = todayISO()
    const makeReceivedPo = (vendorId: string, price: number) => {
      const prId = demoCreatePr(DEMO_BUSINESS_WS_ID, {
        item_id: 'BRG-01',
        qty: 2,
        date: today,
        need_date: today,
        requester: 'Pak Agus',
        approver: 'Rina Kartika',
      })
      demoSaveQuotes(
        prId,
        [
          {
            vendor_id: vendorId,
            unit_price: price,
            shipping: 0,
            lead_days: 1,
            payment_term: 'COD',
            source_date: today,
            is_modified: true,
            is_chosen: true,
          },
        ],
        null,
      )
      demoDecidePr(prId, 'approved', 'Pemasok siap kirim')
      const poId = demoIssuePo(prId, { date: today, eta_date: today })
      demoCreateGrn(poId, { date: today, qty_received: 2, qty_rejected: 0 })
      return poId
    }

    const poA1 = makeReceivedPo('V-01', 295000)
    const poA2 = makeReceivedPo('V-01', 295000)
    const poB1 = makeReceivedPo('V-02', 296000)

    const invA1Id = demoSaveVendorInvoice(poA1, {
      invoice_number: 'INV-KDR-999',
      date: today,
      qty_billed: 2,
      unit_price: 295000,
      shipping: 0,
    })

    // PO2 dari vendor yang sama (V-01) memakai nomor tagihan yang sama (beda huruf/spasi) ditolak
    expect(() =>
      demoSaveVendorInvoice(poA2, {
        invoice_number: '  inv-kdr-999 ',
        date: today,
        qty_billed: 2,
        unit_price: 295000,
        shipping: 0,
      }),
    ).toThrow(/sudah dipakai untuk vendor/i)

    // Revisi PO yang sama tetap diperbolehkan dengan nomor tagihan yang sama
    demoResolveVendorInvoice(invA1Id, 'revision_requested', 'Koreksi harga uji')
    expect(() =>
      demoSaveVendorInvoice(poA1, {
        invoice_number: 'INV-KDR-999',
        date: today,
        qty_billed: 2,
        unit_price: 296000,
        shipping: 0,
      }),
    ).not.toThrow()

    // Vendor BERBEDA (V-02) boleh memakai nomor INV-KDR-999
    expect(() =>
      demoSaveVendorInvoice(poB1, {
        invoice_number: 'INV-KDR-999',
        date: today,
        qty_billed: 2,
        unit_price: 296000,
        shipping: 0,
      }),
    ).not.toThrow()

    // Tagihan yang sudah dibatalkan (voided_at != null) tidak memblokir pemakaian nomor lagi
    expect(
      findDuplicateVendorInvoice({
        poId: poA2,
        vendorId: 'V-01',
        invoiceNumber: 'INV-KDR-999',
        pos: [
          { id: poA1, vendor_id: 'V-01' },
          { id: poA2, vendor_id: 'V-01' },
        ],
        vendorInvoices: [
          {
            id: 'inv-void',
            po_id: poA1,
            invoice_number: 'INV-KDR-999',
            voided_at: '2026-12-14T00:00:00Z',
          },
        ],
      }),
    ).toBeNull()
  })

  it('menolak nama vendor duplikat & memvalidasi format telepon vendor', () => {
    expect(normalizeVendorName('  PT   Agro  Jaya ')).toBe('pt agro jaya')
    expect(validateVendorPhone('')).toEqual({ valid: true, clean: null, error: null })
    expect(validateVendorPhone('  ')).toEqual({ valid: true, clean: null, error: null })
    expect(validateVendorPhone('+62 812-3456-7890')).toEqual({
      valid: true,
      clean: '+62 812-3456-7890',
      error: null,
    })
    expect(validateVendorPhone('1234567').valid).toBe(false)
    expect(validateVendorPhone('0812-abc-9999').valid).toBe(false)
    expect(validateVendorPhone('(0354) 681234').valid).toBe(false)

    // Telepon tidak valid ditolak
    expect(() =>
      demoCreateVendor(DEMO_BUSINESS_WS_ID, {
        name: 'UD Baru Uji',
        phone: '12345',
        payment_term: 'COD',
      }),
    ).toThrow(/minimal 8 digit/i)

    expect(() =>
      demoCreateVendor(DEMO_BUSINESS_WS_ID, {
        name: 'UD Baru Uji',
        phone: '0812-abc-1234',
        payment_term: 'COD',
      }),
    ).toThrow(/angka, spasi/i)

    // Telepon kosong & format valid diterima
    const v1 = demoCreateVendor(DEMO_BUSINESS_WS_ID, {
      name: 'UD Baru Uji',
      phone: '',
      payment_term: 'COD',
    })
    const v2 = demoCreateVendor(DEMO_BUSINESS_WS_ID, {
      name: 'Toko Sawah Uji',
      phone: '+62 813-9000-1122',
      payment_term: 'Net 7',
    })

    // Nama duplikat (abaikan kapital & spasi ganda) ditolak saat tambah & ubah
    expect(() =>
      demoCreateVendor(DEMO_BUSINESS_WS_ID, {
        name: '  ud   baru  uji ',
        phone: '08123456789',
        payment_term: 'COD',
      }),
    ).toThrow(/sudah ada/i)

    expect(() =>
      demoUpdateVendor(v2, {
        name: 'ud  baru uji',
        phone: '+62 813-9000-1122',
        payment_term: 'Net 7',
      }),
    ).toThrow(/sudah ada/i)

    const procBeforeUpdate = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const editSelfCheck = validateVendorInput({
      workspaceId: DEMO_BUSINESS_WS_ID,
      editingVendorId: v1,
      name: 'UD Baru Uji',
      phone: '0812 3456',
      vendors: procBeforeUpdate.vendors,
    })
    expect(editSelfCheck.valid).toBe(true)

    expect(v2).toBeTruthy()
  })

  it('dataset demo awal mematuhi seluruh aturan kontrol pengadaan', () => {
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)

    // 1. Tidak ada PR dengan peminta = penyetuju
    for (const pr of proc.prs) {
      expect(isSamePersonName(pr.requester, pr.approver)).toBe(false)
    }

    // 2. PR yang disetujui & punya < 2 penawaran aktif wajib punya approval_note
    for (const pr of proc.prs) {
      if (pr.approval_status === 'approved') {
        const activeQuotes = proc.quotes.filter(
          (q) => q.pr_id === pr.id && q.is_active,
        )
        if (activeQuotes.length < 2) {
          expect((pr.approval_note ?? '').trim().length).toBeGreaterThan(0)
        }
      }
    }

    // 3. Tidak ada nomor tagihan aktif duplikat untuk vendor yang sama
    const poById = new Map(proc.pos.map((p) => [p.id, p]))
    for (const inv of proc.vendorInvoices) {
      if (inv.voided_at) continue
      const po = poById.get(inv.po_id)!
      const dup = findDuplicateVendorInvoice({
        poId: inv.po_id,
        vendorId: po.vendor_id,
        invoiceNumber: inv.invoice_number,
        pos: proc.pos,
        vendorInvoices: proc.vendorInvoices,
      })
      expect(dup).toBeNull()
    }

    // 4. Tidak ada nama vendor duplikat & semua telepon valid/kosong
    const seenNames = new Set<string>()
    for (const v of proc.vendors) {
      const norm = normalizeVendorName(v.name)
      expect(seenNames.has(norm)).toBe(false)
      seenNames.add(norm)
      expect(validateVendorPhone(v.phone).valid).toBe(true)
    }
  })
})
