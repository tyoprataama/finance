import { afterEach, describe, expect, it, vi } from 'vitest'
import { buildMonthlyRows, buildPoRows, buildSheetTabs, buildTransactionRows } from '../sheets'
import { resolveOpening } from '../balance'
import { writeTabs } from '@/lib/googleSheets'
import type { Category, GoodsReceipt, ProcItem, PurchaseOrder, Transaction } from '@/types'

function tx(
  id: string,
  date: string,
  type: 'income' | 'expense',
  amount: number,
  extra: Partial<Transaction> = {},
): Transaction {
  return {
    id,
    user_id: 'u1',
    category_id: null,
    type,
    amount,
    note: null,
    date,
    voided_at: null,
    created_at: `${date}T00:00:00Z`,
    ...extra,
  }
}

const cats = [{ id: 'c1', name: 'Gaji' } as Category]

describe('buildTransactionRows', () => {
  it('tanpa data hanya header', () => {
    expect(buildTransactionRows([], cats, {}, '2026')).toHaveLength(1)
  })

  it('melewati void, tanggal ISO, nominal angka, teks "=" tetap teks', () => {
    const rows = buildTransactionRows(
      [
        tx('a', '2026-01-05', 'income', 1000, { category_id: 'c1', note: '=SUM(A1)' }),
        tx('b', '2026-01-06', 'expense', 300, { voided_at: '2026-01-07' }),
        tx('c', '2026-01-08', 'expense', 200),
      ],
      cats,
      {},
      '2026',
    )
    expect(rows.slice(1)).toEqual([
      ['2026-01-05', 'Pemasukan', 'Gaji', '=SUM(A1)', 1000, 0, 1000],
      ['2026-01-08', 'Pengeluaran', 'Tanpa kategori', '', 0, 200, 800],
    ])
  })

  it('saldo awal manual di bulan pertama dan di tengah', () => {
    const rows = buildTransactionRows(
      [tx('a', '2026-01-10', 'expense', 100), tx('b', '2026-03-02', 'income', 50)],
      cats,
      { '2026-01': 500, '2026-03': 1000 },
      '2026',
    )
    expect(rows.slice(1).map((r) => [r[0], r[1], r[4], r[5], r[6]])).toEqual([
      ['2026-01-01', 'Saldo awal', 500, 0, 500],
      ['2026-01-10', 'Pengeluaran', 0, 100, 400],
      ['2026-03-01', 'Saldo awal', 600, 0, 1000],
      ['2026-03-02', 'Pemasukan', 50, 0, 1050],
    ])
  })
})

describe('pisah per tahun', () => {
  it('tab terbaru paling kiri, isi urut lama ke baru, saldo dibawa antar tahun', () => {
    const tabs = buildSheetTabs({
      transactions: [
        tx('b', '2026-02-01', 'expense', 300),
        tx('a', '2025-12-30', 'income', 1000),
        tx('c', '2026-01-05', 'income', 50),
      ],
      categories: [],
      overrides: {},
    })
    expect(tabs.map((t) => t.title)).toEqual(['Transaksi 2026', 'Transaksi 2025', 'Ringkasan Bulanan'])
    expect(tabs[0].values.slice(1).map((r) => [r[0], r[4], r[5], r[6]])).toEqual([
      ['2026-01-01', 1000, 0, 1000],
      ['2026-01-05', 50, 0, 1050],
      ['2026-02-01', 0, 300, 750],
    ])
    expect(tabs[1].values).toHaveLength(2)
  })
})

describe('buildMonthlyRows', () => {
  it('sama dengan resolveOpening, termasuk bulan kosong, void dan saldo manual', () => {
    const list = [
      tx('a', '2025-11-03', 'income', 1000),
      tx('b', '2025-11-04', 'expense', 9999, { voided_at: 'x' }),
      tx('c', '2026-01-09', 'expense', 400),
      tx('d', '2026-02-01', 'income', 10),
    ]
    const ov = { '2026-02': 700 }
    const rows = buildMonthlyRows(list, ov)
    expect(rows.slice(1)).toEqual([
      ['2025-11', 0, 1000, 0, 1000],
      ['2025-12', 1000, 1000, 0, 1000],
      ['2026-01', 1000, 1000, 400, 600],
      ['2026-02', 700, 710, 0, 710],
    ])
    for (const r of rows.slice(1)) {
      const [y, m] = String(r[0]).split('-').map(Number)
      expect(resolveOpening(list, ov, y, m - 1).opening).toBe(r[1])
    }
  })
})

describe('tab bisnis', () => {
  it('Stok dan Pesanan hanya untuk saku Bisnis; PO void tidak ikut', () => {
    const po = (id: string, extra: Partial<PurchaseOrder>) =>
      ({ id, number: id, date: '2026-01-02', vendor_name: 'V', total_amount: 100, qty_ordered: 2, voided_at: null, ...extra }) as PurchaseOrder
    const grns = [{ po_id: 'PO-2', qty_received: 2, qty_rejected: 0, voided_at: null } as GoodsReceipt]
    expect(buildPoRows([po('PO-1', {}), po('PO-2', {}), po('PO-3', { voided_at: 'x' })], grns).slice(1)).toEqual([
      ['PO-1', '2026-01-02', 'V', 100, 'Dipesan'],
      ['PO-2', '2026-01-02', 'V', 100, 'Diterima'],
    ])
    const base = { transactions: [], categories: [], overrides: { '2026-01': 0 } }
    expect(buildSheetTabs(base).map((t) => t.title)).toEqual(['Transaksi 2026', 'Ringkasan Bulanan'])
    const items = [
      { name: 'Pupuk', unit: 'kg', stock: 5, min_stock: 2, archived_at: null },
      { name: 'Lama', unit: 'kg', stock: 1, min_stock: 0, archived_at: 'x' },
    ] as ProcItem[]
    const tabs = buildSheetTabs({ ...base, business: { items, pos: [], grns: [] } })
    expect(tabs.map((t) => t.title)).toEqual(['Transaksi 2026', 'Ringkasan Bulanan', 'Stok', 'Pesanan'])
    expect(tabs[2].values).toEqual([['Barang', 'Satuan', 'Stok', 'Stok minimum'], ['Pupuk', 'kg', 5, 2]])
  })
})

describe('writeTabs', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('lebih dari 1000 baris: tab diperbesar, semua baris dikirim RAW, sisa lama dibersihkan', async () => {
    const list = Array.from({ length: 1500 }, (_, i) =>
      tx(`t${i}`, `2026-01-${String((i % 28) + 1).padStart(2, '0')}`, 'income', 1),
    )
    const tabs = buildSheetTabs({ transactions: list, categories: [], overrides: {} })
    expect(tabs[0].values).toHaveLength(1501)

    const calls: { url: string; body: any }[] = []
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null })
      const json = url.includes('drive/v3')
        ? { trashed: false }
        : url.includes('?fields=sheets')
          ? {
              sheets: [
                {
                  properties: { sheetId: 7, title: 'Transaksi 2026', gridProperties: { rowCount: 1000 } },
                  bandedRanges: [{ bandedRangeId: 3 }],
                },
                { properties: { sheetId: 9, title: 'Transaksi 2024', gridProperties: { rowCount: 1000 } } },
              ],
            }
          : url.endsWith('SID:batchUpdate')
            ? { replies: [{}, { addSheet: { properties: { sheetId: 8, title: 'Ringkasan Bulanan' } } }] }
            : {}
      return new Response(JSON.stringify(json), { status: 200 })
    })

    await writeTabs('tok', 'SID', tabs)
    const grow = calls.find((c) => c.url.endsWith(':batchUpdate'))!.body.requests
    expect(grow).toEqual([
      { updateSheetProperties: { properties: { sheetId: 7, gridProperties: { rowCount: 1502 } }, fields: 'gridProperties.rowCount' } },
      { addSheet: { properties: { title: 'Ringkasan Bulanan', gridProperties: { rowCount: 1000 } } } },
    ])
    const write = calls.find((c) => c.url.endsWith('values:batchUpdate'))!.body
    expect(write.valueInputOption).toBe('RAW')
    expect(write.data[0].values).toHaveLength(1501)
    const clear = calls.find((c) => c.url.endsWith('values:batchClear'))!.body
    // tab tahun basi (2024) dikosongkan sampai tinggal judul
    expect(clear.ranges).toEqual(["'Transaksi 2026'!A1502:Z", "'Ringkasan Bulanan'!A3:Z", "'Transaksi 2024'!A2:Z"])

    const format = calls[calls.length - 1].body.requests
    expect(format).toContainEqual({ deleteBanding: { bandedRangeId: 3 } })
    expect(format.filter((r: any) => r.addBanding).map((r: any) => r.addBanding.bandedRange.range.sheetId)).toEqual([7, 8, 9])
    expect(format.filter((r: any) => r.setBasicFilter)[0].setBasicFilter.filter.range.endRowIndex).toBe(1501)
  })

  it('Sheet di tempat sampah atau terhapus dilaporkan sebagai "gone"', async () => {
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ trashed: true }), { status: 200 }))
    await expect(writeTabs('tok', 'SID', [])).rejects.toMatchObject({ code: 'gone' })
    vi.stubGlobal('fetch', async () => new Response('{}', { status: 404 }))
    await expect(writeTabs('tok', 'SID', [])).rejects.toMatchObject({ code: 'gone' })
  })

  it('gagal di tengah (tulis ditolak) melempar galat, tidak lanjut membersihkan', async () => {
    const urls: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      urls.push(url)
      if (url.endsWith('values:batchUpdate')) return new Response('{"error":{"message":"quota"}}', { status: 429 })
      return new Response(JSON.stringify(url.includes('drive') ? {} : { sheets: [] }), { status: 200 })
    })
    const tabs = buildSheetTabs({ transactions: [], categories: [], overrides: {} })
    await expect(writeTabs('tok', 'SID', tabs)).rejects.toThrow('quota')
    expect(urls.some((u) => u.endsWith('batchClear'))).toBe(false)
  })
})
