import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_PO_NUMBER_FORMAT,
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
  countTabNeedsAction,
  evaluateVendorInvoiceMatch,
  formatPoNumber,
  getProcurementCase,
  needsAction,
  nextPoNumber,
  parseNonNegativeQtyInput,
  validateGrnInput,
  validatePoNumberFormat,
  validateQuoteSelection,
} from '../procurement'
import {
  DEMO_BUSINESS_WS_ID,
  DEMO_PERSONAL_WS_ID,
  demoClosePoShort,
  demoCreateGrn,
  demoCreateItem,
  demoCreatePr,
  demoCreateVendor,
  demoDecidePr,
  demoIssuePo,
  demoPayVendorInvoice,
  demoResolveVendorInvoice,
  demoSaveQuotes,
  demoSaveVendorInvoice,
  demoUpdateWorkspace,
  demoUpsertProcurementBudget,
  demoUpsertVendorPrice,
  demoVoidGrn,
  demoVoidPo,
  demoVoidPr,
  demoVoidTransaction,
  demoVoidVendorPayment,
  getDemoProcurement,
  getDemoTransactions,
  resetDemoStore,
} from '@/lib/demo'
import { summarizeRangeBalance } from '../balance'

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
    expect(calcRefDiff(10, 285000, 25000, 295000)).toBe(-75000)
    expect(calcSavingsVsRef(10, 285000, 25000, 295000)).toBe(75000)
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
    const pr = proc.prs.find((p) => p.id === 'PR-2026-016')!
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
    const stages0 = buildStageRows(initial.prs, initial.quotes, initial.pos)
    // Pada seed: PR-2026-016 belum ada penawaran -> Perlu tindakan di Tab 1; Tab 2 & 3 = 0
    expect(countTabNeedsAction(stages0, 1)).toBe(1)
    expect(countTabNeedsAction(stages0, 2)).toBe(0)
    expect(countTabNeedsAction(stages0, 3)).toBe(0)
    // PO yang sudah terbit punya aksi 'Cetak PO' -> tidak dihitung perlu tindakan
    expect(stages0[3].every((r) => !needsAction(r))).toBe(true)

    // Simpan penawaran untuk PR-2026-016 -> Tab 1 turun jadi 0, Tab 2 naik (status Menunggu persetujuan)
    const pr16 = initial.prs.find((p) => p.id === 'PR-2026-016')!
    const draft = buildQuoteComparisonRows(
      pr16,
      initial.vendors,
      initial.vendorPrices,
      initial.quotes,
    )
    const check = validateQuoteSelection(pr16.qty, draft, '', false)
    demoSaveQuotes(pr16.id, check.payload, null)

    const afterQuote = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const stages1 = buildStageRows(
      afterQuote.prs,
      afterQuote.quotes,
      afterQuote.pos,
    )
    expect(countTabNeedsAction(stages1, 1)).toBe(0)
    expect(countTabNeedsAction(stages1, 2)).toBe(1)
    expect(countTabNeedsAction(stages1, 3)).toBe(0)

    // Setujui PR-2026-016 -> Tab 2 jadi Selesai (0), pindah perlu tindakan ke Tab 3 (Terbitkan PO)
    demoDecidePr(pr16.id, 'approved')
    const afterApprove = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const stages2 = buildStageRows(
      afterApprove.prs,
      afterApprove.quotes,
      afterApprove.pos,
    )
    expect(countTabNeedsAction(stages2, 2)).toBe(0)
    expect(countTabNeedsAction(stages2, 3)).toBe(1)
  })

  it('idempoten saat terbitkan PO 2x, menyimpan riwayat harga vendor, dan tidak mengubah saldo "Semua" buku lama', () => {
    const personalBefore = summarizeRangeBalance(
      getDemoTransactions(DEMO_PERSONAL_WS_ID),
      {},
      '2026-01-01',
      '2026-12-31',
    ).closing
    const bizBefore = summarizeRangeBalance(
      getDemoTransactions(DEMO_BUSINESS_WS_ID),
      {},
      '2026-01-01',
      '2026-12-31',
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
    demoDecidePr(prId, 'approved')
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
        '2026-01-01',
        '2026-12-31',
      ).closing,
    ).toBe(personalBefore)
    expect(
      summarizeRangeBalance(
        getDemoTransactions(DEMO_BUSINESS_WS_ID),
        {},
        '2026-01-01',
        '2026-12-31',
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
        approver: 'Budi Santoso (Pemilik)',
      }),
    ).toThrow(/Tanggal butuh tidak boleh sebelum tanggal permintaan/i)

    const initial = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const prId = 'PR-2026-016'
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
    const oldPoCount = getDemoProcurement(DEMO_BUSINESS_WS_ID).pos.filter((p) =>
      p.date.startsWith('2026-'),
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
    const prId = 'PR-2026-016'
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
      date: '2026-12-13',
      eta_date: '2026-12-16',
    })
    const after = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const expectedSeq = String(oldPoCount + 1).padStart(3, '0')
    expect(after.pos.find((p) => p.id === newPoId)?.number).toBe(
      `${expectedSeq}/PO/TMS/XII/2026`,
    )
    expect(after.pos.some((p) => p.number === oldPoNumber)).toBe(true)
  })
})

describe('aturan pengadaan Fase 4 (6.2, 6.5–6.8, 6.10–6.11)', () => {
  beforeEach(() => {
    resetDemoStore()
  })

  it('seed demo memiliki angka 6 tab akurat [1, 0, 0, 0, 1, 1], PO-2026-014 sudah tutup sisa, dan batal btx-2 membuka bayar PO-2026-014', () => {
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const po14 = proc.pos.find((p) => p.id === 'PO-2026-014')!
    expect(po14.closed_short).toBe(true)
    expect(po14.close_reason).toBeTruthy()

    const stages = buildStageRows(
      proc.prs,
      proc.quotes,
      proc.pos,
      proc.items,
      proc.grns,
      proc.vendorInvoices,
      proc.vendorPayments,
    )
    expect(countTabNeedsAction(stages, 1)).toBe(1) // PR-2026-016
    expect(countTabNeedsAction(stages, 2)).toBe(0)
    expect(countTabNeedsAction(stages, 3)).toBe(0)
    expect(countTabNeedsAction(stages, 4)).toBe(0) // PO-2026-014 sudah ditutup sisanya
    expect(countTabNeedsAction(stages, 5)).toBe(1) // PO-2026-013 (Selisih tagihan)
    expect(countTabNeedsAction(stages, 6)).toBe(1) // PO-2026-015 (Siap dibayar)

    const pay14 = proc.vendorPayments.find((p) => p.po_id === 'PO-2026-014')!
    expect(pay14.transaction_id).toBe('btx-2')
    demoVoidTransaction('btx-2', 'Uji batal transaksi pembayaran PO-2026-014')

    const afterVoid = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    expect(
      afterVoid.vendorPayments.find((p) => p.id === pay14.id)?.voided_at,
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
        (r) => r.poId === 'PO-2026-014' && r.actionKind === 'pay',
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

    // Setujui selisih juga membuka kunci bayar (uji pada PO-2026-013 dari seed yang punya selisih +Rp40.000)
    const seedInv13 = proc.vendorInvoices.find(
      (v) => v.po_id === 'PO-2026-013',
    )!
    demoResolveVendorInvoice(
      seedInv13.id,
      'approved_variance',
      'Kenaikan harga disetujui',
    )
    const po13 = getDemoProcurement(DEMO_BUSINESS_WS_ID).pos.find(
      (p) => p.id === 'PO-2026-013',
    )!
    const inv13After = getDemoProcurement(
      DEMO_BUSINESS_WS_ID,
    ).vendorInvoices.find((v) => v.id === seedInv13.id)!
    const eval13 = evaluateVendorInvoiceMatch(po13, 8, inv13After)
    expect(eval13.matchOk).toBe(true)
    expect(eval13.payableAmount).toBe(920000)
  })

  it('Aturan 6.8 & 6.10: bayar membuat tepat 1 transaksi pengeluaran, klik 2x idempoten, batal transaksi atau bayar membuka bayar ulang', () => {
    const txBefore = getDemoTransactions(DEMO_BUSINESS_WS_ID).length
    // PO-2026-015 siap dibayar (4 unit Sprayer x 520.000 = 2.080.000, kategori b-alat)
    const pay1 = demoPayVendorInvoice('PO-2026-015', {
      date: '2026-12-13',
      payment_method: 'transfer',
      note: 'TRX-001',
    })
    const pay2 = demoPayVendorInvoice('PO-2026-015', {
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
        (r) => r.poId === 'PO-2026-015' && r.actionKind === 'pay',
      ),
    ).toBe(true)

    // Bayar ulang -> lalu batalkan dari sisi pembayaran -> transaksi pasangan ikut batal
    const pay3 = demoPayVendorInvoice('PO-2026-015', {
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
          (p) => p.id === 'PO-2026-015',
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
    const m = calcProcurementMetrics({
      vendors: proc.vendors,
      items: proc.items,
      pos: proc.pos,
      grns: proc.grns,
      vendorInvoices: proc.vendorInvoices,
      vendorPayments: proc.vendorPayments,
      budgets: proc.budgets,
      budgetYear: 2026,
    })

    expect(m.totalPaid).toBe(2565000)
    expect(m.totalSavings).toBe(210000)
    expect(m.totalGrns).toBe(3)
    expect(m.onTimeGrns).toBe(3)
    expect(m.onTimePct).toBe(100)
    expect(m.openCommitment).toBe(2960000)
    expect(m.totalBudget).toBe(10500000)

    const v1OnTime = calcVendorOnTime('V-01', proc.pos, proc.grns)
    expect(v1OnTime).toEqual({ totalGrns: 1, onTimeGrns: 1, pct: 100 })
    const v3OnTime = calcVendorOnTime('V-03', proc.pos, proc.grns)
    expect(v3OnTime).toEqual({ totalGrns: 0, onTimeGrns: 0, pct: null })

    const pupukBudget = m.budgetRows.find((b) => b.category === 'Pupuk & Bibit')!
    expect(pupukBudget.paid).toBe(2565000)
    expect(pupukBudget.committed).toBe(0)
    expect(pupukBudget.overBudget).toBe(false)
  })

  it('angka hemat & komitmen memasukkan ongkir sekali per PO, serta pagu bisa diubah lewat demoUpsertProcurementBudget', () => {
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
    const prId = demoCreatePr(DEMO_BUSINESS_WS_ID, {
      item_id: itemId,
      qty: 5,
      date: '2026-12-13',
      need_date: '2026-12-20',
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
          source_date: '2026-12-13',
          is_modified: true,
          is_chosen: true,
        },
      ],
      null,
    )
    demoDecidePr(prId, 'approved')
    // PO terbuka: 5 x 90.000 + ongkir 75.000 = 525.000 vs acuan 500.000 -> hemat = -25.000
    const poId = demoIssuePo(prId, {
      date: '2026-12-13',
      eta_date: '2026-12-15',
    })

    // Atur pagu kategori menjadi 2.900.000 (< paid 2.565.000 + committed 525.000 = 3.090.000 -> overBudget)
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
      category_name: 'Pupuk & Bibit',
      budget_amount: 2900000,
    })

    // Terima telat 1 hari (date 2026-12-16 > eta 2026-12-15) -> ketepatan kirim turun dari 100%
    demoCreateGrn(poId, {
      date: '2026-12-16',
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
      budgetYear: 2026,
    })

    // Hemat = 210.000 (seed) - 25.000 (PO baru dgn ongkir) = 185.000
    expect(m.totalSavings).toBe(185000)
    // Open commitment = 2.960.000 (seed) + 525.000 (termasuk ongkir 75.000) = 3.485.000
    expect(m.openCommitment).toBe(3485000)
    // On time = 3 dari 4 GRN = 75%
    expect(m.onTimeGrns).toBe(3)
    expect(m.totalGrns).toBe(4)
    expect(m.onTimePct).toBe(75)

    const pupukBudget = m.budgetRows.find((b) => b.category === 'Pupuk & Bibit')!
    expect(pupukBudget.budget).toBe(2900000)
    expect(pupukBudget.used).toBe(3090000)
    expect(pupukBudget.overBudget).toBe(true)
  })

  it('anggaran kategori hanya menghitung pemakaian & komitmen PO tahun berjalan sedangkan kartu lain tetap', () => {
    const proc = getDemoProcurement(DEMO_BUSINESS_WS_ID)
    const base = calcProcurementMetrics({
      vendors: proc.vendors,
      items: proc.items,
      pos: proc.pos,
      grns: proc.grns,
      vendorInvoices: proc.vendorInvoices,
      vendorPayments: proc.vendorPayments,
      budgets: proc.budgets,
      budgetYear: 2026,
    })
    const refPrice = proc.items.find(
      (it) => it.id === proc.pos[0].item_id,
    )!.ref_price
    // Tambah 2 PO tahun sebelumnya (2025) di kategori barang proc.pos[0] ("Pupuk & Bibit"):
    // 1) PO 2025 sudah dibayar penuh Rp1.000.000
    // 2) PO 2025 belum dibayar / komitmen terbuka Rp400.000
    const oldPaidPo = {
      ...proc.pos[0],
      id: 'PO-2025-901',
      pr_id: 'PR-2025-901',
      date: '2025-11-10',
      eta_date: '2025-11-15',
      qty_ordered: 10,
      unit_price: 100000,
      shipping: 0,
      total_amount: 1000000,
      closed_short: false,
      voided_at: null,
    }
    const oldOpenPo = {
      ...proc.pos[0],
      id: 'PO-2025-902',
      pr_id: 'PR-2025-902',
      date: '2025-12-01',
      eta_date: '2025-12-10',
      qty_ordered: 5,
      unit_price: 80000,
      shipping: 0,
      total_amount: 400000,
      closed_short: false,
      voided_at: null,
    }
    const oldGrn = {
      ...proc.grns[0],
      id: 'GRN-2025-901',
      number: 'GRN-2025-901',
      po_id: 'PO-2025-901',
      date: '2025-11-14',
      qty_received: 10,
      qty_rejected: 0,
      note: null,
      voided_at: null,
      void_reason: null,
    }
    const oldInv = {
      ...proc.vendorInvoices[0],
      id: 'INV-2025-901',
      po_id: 'PO-2025-901',
      invoice_number: 'INV-OLD-1',
      date: '2025-11-15',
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
      id: 'PAY-2025-901',
      number: 'PAY-2025-901',
      po_id: 'PO-2025-901',
      vendor_invoice_id: 'INV-2025-901',
      transaction_id: null,
      date: '2025-11-20',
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
      budgetYear: 2026,
    })

    expect(m.budgetYear).toBe(2026)

    // Anggaran kategori tahun 2026: PO 2025 tidak ikut dihitung
    const pupukBudget = m.budgetRows.find((b) => b.category === 'Pupuk & Bibit')!
    expect(pupukBudget.paid).toBe(2565000)
    expect(pupukBudget.committed).toBe(0)
    expect(pupukBudget.used).toBe(2565000)

    // Kartu lain tetap menghitung seluruh PO (termasuk tahun 2025)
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
