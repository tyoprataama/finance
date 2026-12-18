import { beforeEach, describe, expect, it } from 'vitest'
import {
  DEMO_BUSINESS_WS_ID,
  demoCreateGrn,
  demoCreateItem,
  demoCreatePr,
  demoCreateReceipt,
  demoCreateStockOpname,
  demoCreateStockOut,
  demoDecidePr,
  demoIssuePo,
  demoMarkReceiptPaid,
  demoSaveQuotes,
  demoVoidGrn,
  demoVoidReceipt,
  demoVoidStockMovement,
  demoVoidTransaction,
  getDemoProcurement,
  getDemoReceipts,
  resetDemoStore,
} from '@/lib/demo'
import type { GoodsReceipt, ProcItem, PurchaseOrder, Receipt, VendorPrice } from '@/types'
import { shiftDateISO, todayISO } from '../format'
import {
  calcItemProfit,
  calcReorderPlans,
  calcStockValue,
  calcUnitCost,
  describeReorderPlan,
  getSuggestedReorderQty,
  isItemLowStock,
  replayAvgCost,
  type ReorderInput,
} from '../stock'

const WS = DEMO_BUSINESS_WS_ID
const today = todayISO()

const newItem = (stock: number, ref_price = 100) =>
  demoCreateItem(WS, { name: 'Barang Uji', category_name: 'Alat', unit: 'pcs', ref_price, stock })

const state = (id: string) => {
  const p = getDemoProcurement(WS)
  const it = p.items.find((x) => x.id === id)!
  const last = p.stockLedger.filter((l) => l.item_id === id).pop()
  if (last) expect(last.stock_after).toBe(it.stock)
  return [it.stock, it.avg_cost, it.avg_cost_is_estimate]
}

const sell = (lines: [string | null, number][], status: 'paid' | 'unpaid' = 'unpaid') =>
  demoCreateReceipt(WS, {
    doc_type: 'receipt',
    date: today,
    payment_method: 'cash',
    status,
    discount: 0,
    tax_rate: 0,
    items: lines.map(([item_id, qty]) => ({ name: 'Baris', unit: 'dus', qty, unit_price: 400, item_id })),
  })
const receipt = (id: string) => getDemoReceipts(WS).find((r) => r.id === id)!

function makePo(item_id: string, qty: number, unit_price: number, shipping = 0, fx?: { vendor: string; rate: number }) {
  const pr = demoCreatePr(WS, {
    item_id,
    qty,
    date: today,
    need_date: today,
    requester: 'Peminta Uji',
    approver: 'Penyetuju Uji',
  })
  demoSaveQuotes(
    pr,
    [{ vendor_id: fx?.vendor ?? 'V-01', unit_price, shipping, ...(fx && { currency: 'USD', fx_rate: fx.rate, unit_price_fx: unit_price, shipping_fx: shipping }), is_chosen: true }] as never,
    null,
  )
  demoDecidePr(pr, 'approved', 'Vendor tunggal')
  return demoIssuePo(pr, { date: today, eta_date: today } as never)
}
const receive = (poId: string, qty_received: number, qty_rejected = 0) =>
  demoCreateGrn(poId, { date: today, qty_received, qty_rejected })
const buy = (itemId: string, qty: number, price: number) => receive(makePo(itemId, qty, price), qty)

describe('Nota memotong stok (demo, aturan sama dengan Migrasi 11)', () => {
  beforeEach(() => resetDemoStore())

  it('memotong stok saat dibuat, menjumlahkan barang yang sama, dan mengabaikan baris jasa', () => {
    const id = newItem(10)
    const nota = receipt(sell([[id, 2], [null, 1], [id, 3]]))
    expect(state(id)).toEqual([5, 100, true])
    expect(nota.items.map((i) => [i.unit, i.unit_cost, i.cost_is_estimate])).toEqual([
      ['pcs', 100, true],
      ['dus', null, false],
      ['pcs', 100, true],
    ])
    const rows = getDemoProcurement(WS).stockLedger.filter((l) => l.ref_code === nota.number)
    expect(rows.map((l) => [l.ref_type, l.delta])).toEqual([['receipt', -5]])
  })

  it('menolak seluruh nota bila jumlah dua baris melebihi stok', () => {
    const id = newItem(5)
    const before = getDemoReceipts(WS).length
    expect(() => sell([[id, 3], [id, 3]], 'paid')).toThrow(
      'Stok tidak mencukupi: Barang Uji (tersedia 5 pcs, diminta 6 pcs)',
    )
    expect(getDemoReceipts(WS).length).toBe(before)
    expect(state(id)).toEqual([5, 100, true])
  })

  it('batal transaksi tidak mengembalikan stok; batal nota mengembalikan tepat satu kali', () => {
    const id = newItem(10)
    const nota = sell([[id, 4]], 'paid')
    demoVoidTransaction(receipt(nota).transaction_id!, 'Salah catat')
    expect(receipt(nota)).toMatchObject({ status: 'unpaid', voided_at: null })
    expect(state(id)).toEqual([6, 100, true])
    demoMarkReceiptPaid(nota)
    expect(state(id)).toEqual([6, 100, true])
    demoVoidReceipt(nota, 'Retur')
    demoVoidReceipt(nota, 'Retur')
    expect(state(id)).toEqual([10, 100, true])
  })
})

describe('harga rata-rata bergerak', () => {
  beforeEach(() => resetDemoStore())

  it('contoh pemilik: stok sempat minus saat hitung ulang, rata-rata = harga barang masuk', () => {
    const id = newItem(10)
    const a = buy(id, 10, 200)
    expect(state(id)).toEqual([20, 150, true])
    const nota = sell([[id, 15]])
    expect(() => demoVoidGrn(a, 'Terpakai')).toThrow(/sudah terpakai \(stok 5 pcs, diterima 10 pcs\)/)
    buy(id, 10, 300)
    expect(state(id)).toEqual([15, 250, true])
    demoVoidGrn(a, 'Salah kirim')
    expect(state(id)).toEqual([5, 300, false])
    expect(receipt(nota).items[0].unit_cost).toBe(150)

    // Nota batal: 15 pcs kembali pada 150 yang tersimpan, bukan 300
    demoVoidReceipt(nota, 'Retur')
    expect(state(id)).toEqual([20, 187.5, true])
  })

  it('ongkir dan kurs PO masuk harga, 4 angka desimal', () => {
    const id = newItem(0)
    const po = makePo(id, 3, 1000, 100)
    receive(po, 1)
    receive(po, 2, 1)
    expect(state(id)).toEqual([3, 1033.3333, false])

    const usd = newItem(0, 6000)
    receive(makePo(usd, 1000, 0.35, 0, { vendor: 'V-06', rate: 16237 }), 400)
    expect(state(usd)).toEqual([400, 5682.95, false])
    expect(calcStockValue({ stock: 3, avg_cost: 1033.3333 })).toBe(3100)
    expect(calcUnitCost(5682950, 1000)).toBe(5682.95)
  })

  it('barang keluar yang dibatalkan dianggap tidak pernah ada; opname lebih memakai rata-rata', () => {
    const id = newItem(0)
    receive(makePo(id, 3, 1000, 100), 3)
    const mov = demoCreateStockOut(WS, { item_id: id, date: today, qty: 3, reason_code: 'sale' })
    buy(id, 3, 2000)
    expect(state(id)).toEqual([3, 2000, false])
    demoVoidStockMovement(mov, 'Dobel dengan nota')
    expect(state(id)).toEqual([6, 1516.6667, false])
    demoCreateStockOpname(WS, { item_id: id, date: today, physical_stock: 8 })
    expect(state(id)).toEqual([8, 1516.6667, false])
  })

  it('penerimaan sebelum "Nilai awal" dibatalkan: keluar pada rata-rata saat itu', () => {
    const row = (ref_type: string, ref_code: string, delta: number, stock_after: number, unit_cost?: number) => ({
      ref_type,
      ref_code,
      delta,
      stock_after,
      unit_cost,
      cost_is_estimate: ref_type === 'cost_opening',
    })
    const entries = [
      row('opening', 'STOK-AWAL', 10, 10),
      row('grn', 'GRN-LAMA', 10, 20),
      row('cost_opening', 'NILAI-AWAL', 0, 20, 100),
      row('grn', 'GRN-BARU', 10, 30, 400),
      row('grn_void', 'GRN-LAMA', -10, 20),
    ]
    expect(replayAvgCost(entries, 100)).toEqual({ avg_cost: 200, avg_cost_is_estimate: true })
    // Stok setelah pembatalan benar-benar 20, jadi pembelian berikutnya dicampur dengan 20
    expect(replayAvgCost([...entries, row('grn', 'GRN-3', 20, 40, 300)], 100).avg_cost).toBe(250)
  })
})

describe('laba kotor per barang', () => {
  const rec = (over: Partial<Receipt>): Receipt =>
    ({
      date: '2026-12-10',
      discount: 100,
      voided_at: null,
      items: [
        { item_id: 'A', qty: 2, unit_price: 300, unit_cost: 100.25, cost_is_estimate: true },
        { item_id: null, qty: 1, unit_price: 400 },
      ],
      ...over,
    }) as Receipt

  it('memakai harga pokok tersimpan, diskon sebanding, tanpa nota batal dan di luar rentang', () => {
    const rows = calcItemProfit(
      [rec({}), rec({ voided_at: 'x' }), rec({ date: '2026-11-30' })],
      '2026-12-01',
      '2026-12-31',
    )
    // Jual 600 - diskon 60 = 540; pokok 2 x 100,25 = 200,5 -> 201
    expect(rows).toEqual([
      { itemId: 'A', qty: 2, revenue: 540, cost: 201, profit: 339, isEstimate: true },
    ])
  })
})

describe('titik pesan ulang', () => {
  const T = '2026-12-18'
  const item = { id: 'A', stock: 20, min_stock: 10, archived_at: null } as ProcItem
  const sale = (daysAgo: number, qty: number, voided = false) =>
    ({
      date: shiftDateISO(T, -daysAgo),
      voided_at: voided ? 'x' : null,
      items: [{ item_id: 'A', qty }],
    }) as Receipt
  const price = (vendor_id: string, lead_days: number) =>
    ({ item_id: 'A', vendor_id, lead_days }) as VendorPrice
  const po = (over: Partial<PurchaseOrder>) =>
    ({
      id: 'P1',
      item_id: 'A',
      vendor_id: 'V1',
      date: '2026-12-01',
      created_at: '',
      qty_ordered: 10,
      voided_at: null,
      closed_short: false,
      ...over,
    }) as PurchaseOrder
  const plan = (over: Partial<ReorderInput>) =>
    calcReorderPlans({
      items: [item],
      receipts: [],
      stockMovements: [],
      pos: [],
      grns: [],
      vendorPrices: [price('V1', 5), price('V2', 9)],
      today: T,
      ...over,
    }).get('A')!

  it('kurang dari 30 hari memakai stok minimum; mulai 30 hari dibagi jumlah hari yang ada', () => {
    expect(plan({ receipts: [sale(28, 300)] })).toMatchObject({ source: 'minimum', point: 10, usageDays: 29 })
    // 60 pcs / 30 hari x 9 hari (vendor terlama, belum pernah PO) + 10
    const p = plan({ receipts: [sale(29, 60)] })
    expect(p).toMatchObject({ source: 'usage', usageDays: 30, avgDaily: 2, leadDays: 9, point: 28 })
    expect(describeReorderPlan(p, 'pcs')).toContain('Pemakaian 2 pcs/hari (catatan 30 hari) x lama kirim 9 hari')
  })

  it('lebih dari 90 hari hanya menghitung 90 hari terakhir; nota batal dan barang rusak diabaikan', () => {
    const p = plan({
      receipts: [sale(200, 999), sale(90, 999), sale(89, 90), sale(1, 500, true)],
      stockMovements: [
        { item_id: 'A', movement_type: 'out', reason_code: 'usage', date: T, qty: 90, voided_at: null },
        { item_id: 'A', movement_type: 'out', reason_code: 'damaged', date: T, qty: 500, voided_at: null },
        { item_id: 'A', movement_type: 'out', reason_code: 'sale', date: T, qty: 500, voided_at: 'x' },
      ] as never,
      pos: [po({ qty_ordered: 10, closed_short: true })],
    })
    // 180 / 90 x 5 hari (vendor PO terakhir) + 10
    expect(p).toMatchObject({ usageDays: 90, avgDaily: 2, leadDays: 5, point: 20, onOrder: 0 })
    expect(isItemLowStock(item, p)).toBe(true)
  })

  it('sisa PO aktif ikut dihitung; PO batal dan ditutup tidak', () => {
    const grns = [{ po_id: 'P1', qty_received: 4, voided_at: null }] as GoodsReceipt[]
    const low = { ...item, stock: 8 }
    const none = plan({ items: [low] })
    expect(isItemLowStock(low, none)).toBe(true)
    expect(getSuggestedReorderQty(none)).toBe(12)

    const withPo = plan({ items: [low], pos: [po({})], grns })
    expect(withPo).toMatchObject({ onOrder: 6, available: 14 })
    expect(isItemLowStock(low, withPo)).toBe(false)
    expect(getSuggestedReorderQty(withPo)).toBe(6)

    for (const dead of [{ voided_at: 'x' }, { closed_short: true }]) {
      expect(plan({ items: [low], pos: [po(dead)], grns }).onOrder).toBe(0)
    }
  })

  it('stok minimum 0 tetap tidak dipantau walau ada pemakaian', () => {
    const off = { ...item, stock: 0, min_stock: 0 }
    const p = plan({ items: [off], receipts: [sale(60, 100)] })
    expect(p).toMatchObject({ source: 'off', point: 0 })
    expect(isItemLowStock(off, p)).toBe(false)
  })
})

describe('data demo gudang', () => {
  it('konsisten pada tanggal mana pun: riwayat nyambung, stok tidak minus, nota punya harga pokok', () => {
    for (const ref of ['2026-03-01', '2026-01-05', '2026-12-18', '2026-07-31', '2028-02-29']) {
      resetDemoStore(ref)
      const p = getDemoProcurement(WS)
      const running = new Map<string, number>()
      for (const l of p.stockLedger) {
        expect(l.stock_before).toBe(running.get(l.item_id) ?? 0)
        expect(l.stock_after).toBeGreaterThanOrEqual(0)
        running.set(l.item_id, l.stock_after)
      }
      for (const it of p.items) {
        expect(it.stock).toBe(running.get(it.id))
        expect(it.avg_cost).toBeGreaterThan(0)
      }
      const linked = getDemoReceipts(WS).flatMap((r) => r.items).filter((i) => i.item_id)
      expect(linked.length).toBeGreaterThanOrEqual(10)
      expect(linked.every((i) => (i.unit_cost ?? 0) > 0 && i.unit_price > i.unit_cost!)).toBe(true)
      const plans = calcReorderPlans({ ...p, receipts: getDemoReceipts(WS), today: ref })
      expect([...plans.values()].some((x) => x.source === 'usage')).toBe(true)
    }
    resetDemoStore()
  })
})
