import type {
  Category,
  GoodsReceipt,
  ProcItem,
  PurchaseOrder,
  Transaction,
} from '@/types'
import { balanceBefore } from './balance'
import { isPoReceiveDone } from './procurement'
import { buildReport } from './report'

export type Cell = string | number
export interface SheetTab {
  title: string
  values: Cell[][]
  /** Indeks kolom berisi rupiah (untuk format angka). */
  money?: number[]
}

export const TX_HEADER = ['Tanggal', 'Jenis', 'Kategori', 'Catatan', 'Pemasukan', 'Pengeluaran', 'Saldo']
export const TX_MONEY = [4, 5, 6]

export interface BusinessSheetData {
  items: ProcItem[]
  pos: PurchaseOrder[]
  grns: GoodsReceipt[]
}

/** Bulan-bulan (YYYY-MM) yang punya transaksi aktif atau saldo awal manual, urut. */
function ledgerMonths(
  transactions: Transaction[],
  overrides: Record<string, number>,
): string[] {
  const set = new Set(Object.keys(overrides))
  for (const t of transactions) if (!t.voided_at) set.add(t.date.slice(0, 7))
  return [...set].sort()
}

/**
 * Satu tahun buku kas: tanpa yang void, urut lama ke baru (saldo berjalan ke bawah),
 * dibuka dengan saldo bawaan tahun sebelumnya.
 */
export function buildTransactionRows(
  transactions: Transaction[],
  categories: Category[],
  overrides: Record<string, number>,
  year: string,
): Cell[][] {
  const startISO = `${year}-01-01`
  const report = buildReport({
    transactions: transactions.filter((t) => t.date.startsWith(year)),
    categories,
    periodLabel: year,
    opening: balanceBefore(transactions, overrides, startISO),
    overrides,
    startISO,
    endISO: `${year}-12-01`,
  })
  return [
    TX_HEADER,
    ...report.rows.map((r) => [
      r.iso,
      r.typeLabel === '—' ? 'Saldo awal' : r.typeLabel,
      r.category,
      r.note,
      r.income,
      r.expense,
      r.balance,
    ]),
  ]
}

/** Tab "Ringkasan Bulanan": satu baris per bulan, termasuk bulan tanpa transaksi. */
export function buildMonthlyRows(
  transactions: Transaction[],
  overrides: Record<string, number>,
): Cell[][] {
  const header = [
    'Bulan',
    'Saldo awal',
    'Pemasukan (termasuk saldo awal)',
    'Pengeluaran',
    'Saldo akhir',
  ]
  const months = ledgerMonths(transactions, overrides)
  if (months.length === 0) return [header]
  const inc = new Map<string, number>()
  const exp = new Map<string, number>()
  for (const t of transactions) {
    if (t.voided_at) continue
    const map = t.type === 'income' ? inc : exp
    const k = t.date.slice(0, 7)
    map.set(k, (map.get(k) ?? 0) + Number(t.amount))
  }
  const rows: Cell[][] = [header]
  const last = months[months.length - 1]
  let [y, m] = months[0].split('-').map(Number)
  let closing = 0
  for (;;) {
    const k = `${y}-${String(m).padStart(2, '0')}`
    if (k > last) break
    const opening = overrides[k] ?? closing
    const i = inc.get(k) ?? 0
    const e = exp.get(k) ?? 0
    closing = opening + i - e
    rows.push([k, opening, opening + i, e, closing])
    if (++m > 12) {
      m = 1
      y++
    }
  }
  return rows
}

export function buildStockRows(items: ProcItem[]): Cell[][] {
  return [
    ['Barang', 'Satuan', 'Stok', 'Stok minimum'],
    ...items
      .filter((i) => !i.archived_at)
      .map((i) => [i.name, i.unit, Number(i.stock), Number(i.min_stock ?? 0)]),
  ]
}

export function buildPoRows(pos: PurchaseOrder[], grns: GoodsReceipt[]): Cell[][] {
  return [
    ['Nomor PO', 'Tanggal', 'Vendor', 'Total', 'Status'],
    ...pos
      .filter((p) => !p.voided_at)
      .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
      .map((p) => [
        p.number,
        p.date,
        p.vendor_name,
        Number(p.total_amount),
        p.closed_short
          ? 'Ditutup sebagian'
          : isPoReceiveDone(p, grns)
            ? 'Diterima'
            : 'Dipesan',
      ]),
  ]
}

/** Semua tab buatan app untuk satu saku. Tab lain di Sheet tidak disentuh. */
export function buildSheetTabs(input: {
  transactions: Transaction[]
  categories: Category[]
  overrides: Record<string, number>
  business?: BusinessSheetData
}): SheetTab[] {
  const years = [
    ...new Set(ledgerMonths(input.transactions, input.overrides).map((m) => m.slice(0, 4))),
  ].reverse() // tab tahun terbaru paling kiri
  if (years.length === 0) years.push(String(new Date().getFullYear()))
  const tabs: SheetTab[] = [
    ...years.map((y) => ({
      title: `Transaksi ${y}`,
      values: buildTransactionRows(input.transactions, input.categories, input.overrides, y),
      money: TX_MONEY,
    })),
    {
      title: 'Ringkasan Bulanan',
      values: buildMonthlyRows(input.transactions, input.overrides),
      money: [1, 2, 3, 4],
    },
  ]
  if (input.business) {
    tabs.push(
      { title: 'Stok', values: buildStockRows(input.business.items) },
      { title: 'Pesanan', values: buildPoRows(input.business.pos, input.business.grns), money: [3] },
    )
  }
  return tabs
}
