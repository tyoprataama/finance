import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEFAULT_PO_NUMBER_FORMAT,
  buildQuoteComparisonRows,
  buildStageRows,
  calcLineAmount,
  calcQuoteTotal,
  calcRefDiff,
  calcSavingsVsRef,
  countTabNeedsAction,
  formatPoNumber,
  getProcurementCase,
  needsAction,
  nextPoNumber,
  validatePoNumberFormat,
  validateQuoteSelection,
} from '../procurement'
import {
  DEMO_BUSINESS_WS_ID,
  DEMO_PERSONAL_WS_ID,
  demoCreateItem,
  demoCreatePr,
  demoCreateVendor,
  demoDecidePr,
  demoIssuePo,
  demoSaveQuotes,
  demoUpdateWorkspace,
  demoUpsertVendorPrice,
  demoVoidPo,
  demoVoidPr,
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
