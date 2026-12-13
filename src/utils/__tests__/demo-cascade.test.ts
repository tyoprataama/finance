import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEMO_BUSINESS_WS_ID,
  DEMO_PERSONAL_WS_ID,
  demoArchiveCategory,
  demoCreateReceipt,
  demoMarkReceiptPaid,
  demoRestoreCategory,
  demoUpdateWorkspace,
  demoVoidReceipt,
  demoVoidTransaction,
  getDemoCategories,
  getDemoReceipts,
  getDemoTransactions,
  resetDemoStore,
} from '@/lib/demo'
import { todayISO } from '@/utils/format'

describe('demo workspace isolation & cascading void rules (Aturan 6.9, 6.10, 6.11)', () => {
  beforeEach(() => {
    resetDemoStore()
  })

  it('memisahkan kategori, transaksi, dan nota antara buku Pribadi dan Bisnis', () => {
    const pTx = getDemoTransactions(DEMO_PERSONAL_WS_ID)
    const bTx = getDemoTransactions(DEMO_BUSINESS_WS_ID)
    expect(pTx.some((t) => t.id.startsWith('btx-'))).toBe(false)
    expect(bTx.some((t) => t.id.startsWith('dt'))).toBe(false)
    expect(getDemoCategories(DEMO_PERSONAL_WS_ID).length).toBeGreaterThan(0)
    expect(getDemoCategories(DEMO_BUSINESS_WS_ID).length).toBe(8)
  })

  it('nota lunas membuat tepat 1 transaksi; tandai lunas 2x bersifat idempoten', () => {
    const beforeCount = getDemoTransactions(DEMO_BUSINESS_WS_ID).length
    const recId = demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
      doc_type: 'invoice',
      date: '2026-12-12',
      customer_name: 'Koperasi Uji',
      payment_method: 'transfer',
      status: 'unpaid',
      discount: 0,
      tax_rate: 0,
      items: [{ name: 'NPK', unit: 'sak', qty: 2, unit_price: 340000 }],
    })
    expect(getDemoTransactions(DEMO_BUSINESS_WS_ID).length).toBe(beforeCount)

    const tx1 = demoMarkReceiptPaid(recId)
    const tx2 = demoMarkReceiptPaid(recId)
    expect(tx1).toBeTruthy()
    expect(tx2).toBe(tx1)
    expect(getDemoTransactions(DEMO_BUSINESS_WS_ID).length).toBe(
      beforeCount + 1,
    )
  })

  it('membatalkan nota ikut membatalkan transaksi pasangannya, dan sebaliknya', () => {
    const recId = demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
      doc_type: 'receipt',
      date: '2026-12-12',
      customer_name: 'Pembeli Tunai',
      payment_method: 'cash',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      items: [{ name: 'Bibit', unit: 'pack', qty: 3, unit_price: 75000 }],
    })
    const createdRec = getDemoReceipts(DEMO_BUSINESS_WS_ID).find(
      (r) => r.id === recId,
    )!
    expect(createdRec.transaction_id).toBeTruthy()

    // Batalkan transaksi -> nota kembali unpaid
    demoVoidTransaction(createdRec.transaction_id!, 'Pembatalan uji')
    const afterVoidTxRec = getDemoReceipts(DEMO_BUSINESS_WS_ID).find(
      (r) => r.id === recId,
    )!
    expect(afterVoidTxRec.status).toBe('unpaid')
    expect(afterVoidTxRec.transaction_id).toBeNull()

    // Lunasi lagi lalu batalkan nota -> transaksi pasangannya ikut dibatalkan
    const relinkedTxId = demoMarkReceiptPaid(recId)!
    demoVoidReceipt(recId, 'Nota salah cetak')
    const voidedRec = getDemoReceipts(DEMO_BUSINESS_WS_ID).find(
      (r) => r.id === recId,
    )!
    const pairedTx = getDemoTransactions(DEMO_BUSINESS_WS_ID).find(
      (t) => t.id === relinkedTxId,
    )!
    expect(voidedRec.voided_at).toBeTruthy()
    expect(pairedTx.voided_at).toBeTruthy()
  })

  it('mengarsipkan dan memulihkan kategori tanpa menghapus data', () => {
    const cats = getDemoCategories(DEMO_BUSINESS_WS_ID)
    const target = cats[0]
    demoArchiveCategory(target.id)
    expect(
      getDemoCategories(DEMO_BUSINESS_WS_ID).find((c) => c.id === target.id)
        ?.archived_at,
    ).toBeTruthy()
    demoRestoreCategory(target.id)
    expect(
      getDemoCategories(DEMO_BUSINESS_WS_ID).find((c) => c.id === target.id)
        ?.archived_at,
    ).toBeNull()
  })

  it('menolak nota dengan item berharga 0, diskon > subtotal, atau total 0 (Poin 2)', () => {
    expect(() =>
      demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
        doc_type: 'receipt',
        date: '2026-12-12',
        payment_method: 'cash',
        status: 'paid',
        discount: 0,
        tax_rate: 0,
        items: [{ name: 'Item Nol', unit: 'pcs', qty: 1, unit_price: 0 }],
      }),
    ).toThrow(/Harga setiap item/i)

    expect(() =>
      demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
        doc_type: 'receipt',
        date: '2026-12-12',
        payment_method: 'cash',
        status: 'paid',
        discount: 50000,
        tax_rate: 0,
        items: [{ name: 'Item Murah', unit: 'pcs', qty: 1, unit_price: 20000 }],
      }),
    ).toThrow(/Diskon tidak boleh melebihi subtotal/i)

    expect(() =>
      demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
        doc_type: 'receipt',
        date: '2026-12-12',
        payment_method: 'cash',
        status: 'paid',
        discount: 20000,
        tax_rate: 0,
        items: [{ name: 'Item Gratis', unit: 'pcs', qty: 1, unit_price: 20000 }],
      }),
    ).toThrow(/Total nota harus lebih dari 0/i)

    expect(() =>
      demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
        doc_type: 'receipt',
        date: '',
        payment_method: 'cash',
        status: 'paid',
        discount: 0,
        tax_rate: 0,
        items: [{ name: 'Item Valid', unit: 'pcs', qty: 1, unit_price: 10000 }],
      }),
    ).toThrow(/Tanggal nota wajib diisi/i)
  })

  it('mempertahankan PPN tersimpan pada invoice lama saat PKP dimatikan (Poin 4)', () => {
    demoUpdateWorkspace(DEMO_BUSINESS_WS_ID, { is_pkp: true })
    const recId = demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
      doc_type: 'invoice',
      date: '2026-12-01',
      customer_name: 'PT Klien Lama',
      payment_method: 'transfer',
      status: 'unpaid',
      discount: 0,
      tax_rate: 11,
      items: [{ name: 'Jasa Tanam', unit: 'paket', qty: 1, unit_price: 1000000 }],
    })

    // Nonaktifkan PKP setelah invoice dibuat
    demoUpdateWorkspace(DEMO_BUSINESS_WS_ID, { is_pkp: false })

    const storedRec = getDemoReceipts(DEMO_BUSINESS_WS_ID).find(
      (r) => r.id === recId,
    )!
    expect(storedRec.tax_rate).toBe(11)

    const txId = demoMarkReceiptPaid(recId, '2026-12-13')!
    const paidTx = getDemoTransactions(DEMO_BUSINESS_WS_ID).find(
      (t) => t.id === txId,
    )!
    expect(paidTx.amount).toBe(1110000)
  })

  it('tanggal transaksi "Tandai lunas" = hari dibayar, sedangkan lunas saat dibuat = tanggal nota (Poin 6)', () => {
    // 1. Lunas saat dibuat -> pakai tanggal nota ('2026-12-03')
    const paidOnCreateId = demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
      doc_type: 'receipt',
      date: '2026-12-03',
      customer_name: 'Tunai Tanggal Nota',
      payment_method: 'cash',
      status: 'paid',
      discount: 0,
      tax_rate: 0,
      items: [{ name: 'Bibit', unit: 'pack', qty: 2, unit_price: 50000 }],
    })
    const recPaidOnCreate = getDemoReceipts(DEMO_BUSINESS_WS_ID).find(
      (r) => r.id === paidOnCreateId,
    )!
    const txPaidOnCreate = getDemoTransactions(DEMO_BUSINESS_WS_ID).find(
      (t) => t.id === recPaidOnCreate.transaction_id,
    )!
    expect(txPaidOnCreate.date).toBe('2026-12-03')

    // 2. Belum lunas tanggal '2026-12-01', dilunasi belakangan -> pakai hari dibayar (todayISO())
    const unpaidId = demoCreateReceipt(DEMO_BUSINESS_WS_ID, {
      doc_type: 'invoice',
      date: '2026-12-01',
      customer_name: 'Klien Kredit',
      payment_method: 'transfer',
      status: 'unpaid',
      discount: 0,
      tax_rate: 0,
      items: [{ name: 'Pupuk', unit: 'sak', qty: 1, unit_price: 300000 }],
    })
    const markedTxId = demoMarkReceiptPaid(unpaidId)!
    const markedTx = getDemoTransactions(DEMO_BUSINESS_WS_ID).find(
      (t) => t.id === markedTxId,
    )!
    expect(markedTx.date).toBe(todayISO())
  })
})
