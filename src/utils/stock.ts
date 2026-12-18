import type {
  GoodsReceipt,
  ProcItem,
  PurchaseOrder,
  Receipt,
  StockLedgerEntry,
  StockMovement,
  VendorPrice,
} from '@/types'
import { shiftDateISO } from './format'
import { getPoReceivedQty } from './procurement'

// ============================================================
// Gudang tahap 1 (Migrasi 11): harga rata-rata, laba kotor, titik pesan ulang
// ============================================================

// Dihitung dengan bilangan bulat (qty x 100, harga x 10.000) supaya pembulatannya
// persis sama dengan numeric di Postgres.
const qtyUnits = (n: number) => BigInt(Math.round((Number(n) || 0) * 100))
const costUnits = (n: number) => BigInt(Math.round((Number(n) || 0) * 10_000))
const divRound = (num: bigint, den: bigint) => (2n * num + den) / (2n * den)

function roundQty(n: number): number {
  return Math.round((Number(n) || 0) * 100) / 100
}

/** Harga beli per satuan (4 desimal) dari total PO rupiah, sudah termasuk ongkir dan kurs PO. */
export function calcUnitCost(totalIDR: number, qtyOrdered: number): number {
  const qty = qtyUnits(qtyOrdered)
  if (qty <= 0n) return 0
  return Number(divRound(costUnits(totalIDR) * 100n, qty)) / 10_000
}

type CostEntry = Pick<
  StockLedgerEntry,
  'ref_type' | 'ref_code' | 'delta' | 'stock_after' | 'unit_cost' | 'cost_is_estimate'
>

export interface AvgCost {
  avg_cost: number | null
  avg_cost_is_estimate: boolean
}

const VOIDABLE = ['grn', 'stock_out', 'stock_opname']

/**
 * Harga rata-rata satu barang, dihitung ulang dari riwayat stoknya (sama dengan
 * finance_recalc_avg_cost di Migrasi 11). `entries` harus urut waktu pencatatan.
 * Dokumen batal dianggap tidak pernah ada, kecuali Nota: barangnya kembali pada
 * harga pokok yang tersimpan di baris Nota.
 */
export function replayAvgCost(entries: CostEntry[], refPrice: number): AvgCost {
  const start = entries.findIndex((e) => e.ref_type === 'cost_opening')
  const rows = start > 0 ? entries.slice(start) : entries
  const keys = new Set(rows.map((e) => `${e.ref_type}|${e.ref_code}`))

  let stock = 0n
  let avg: bigint | null = null
  let estimate = false
  for (const e of rows) {
    if (e.ref_type === 'cost_opening') {
      stock = qtyUnits(e.stock_after)
      avg = costUnits(e.unit_cost ?? 0)
      estimate = Boolean(e.cost_is_estimate)
      continue
    }
    const base = e.ref_type.replace(/_void$/, '')
    const pair = base === e.ref_type ? `${base}_void` : base
    if (VOIDABLE.includes(base) && keys.has(`${pair}|${e.ref_code}`)) continue

    const delta = qtyUnits(e.delta)
    if (delta > 0n) {
      let cost = e.unit_cost != null ? costUnits(e.unit_cost) : null
      let costEstimate = Boolean(e.cost_is_estimate)
      if (cost === null && avg === null) {
        cost = costUnits(refPrice)
        costEstimate = true
      }
      if (cost !== null) {
        // Stok 0 atau minus: tidak ada sisa lama untuk dicampur
        if (stock <= 0n || avg === null) {
          avg = cost
          estimate = costEstimate
        } else {
          avg = divRound(stock * avg + delta * cost, stock + delta)
          estimate = estimate || costEstimate
        }
      }
    }
    stock += delta
  }
  return {
    avg_cost: avg === null ? null : Number(avg) / 10_000,
    avg_cost_is_estimate: estimate,
  }
}

/** Nilai stok dalam rupiah bulat. */
export function calcStockValue(item: Pick<ProcItem, 'stock' | 'avg_cost'>): number {
  return Math.round((Number(item.stock) || 0) * (Number(item.avg_cost) || 0))
}

// ---------- Nota memotong stok ----------

export type ReceiptStockItem = Pick<ProcItem, 'id' | 'name' | 'unit' | 'stock' | 'archived_at'>

interface LinkedLine {
  item_id?: string | null
  qty: number
}

/** Jumlah per barang pada satu nota; barang yang sama di beberapa baris dijumlahkan. */
export function sumLinkedQty(lines: LinkedLine[]): Map<string, number> {
  const sums = new Map<string, number>()
  for (const l of lines) {
    if (!l.item_id) continue
    sums.set(l.item_id, roundQty((sums.get(l.item_id) ?? 0) + roundQty(l.qty)))
  }
  return sums
}

/** Pesan penolakan nota (sama dengan finance_create_receipt), atau null bila stok cukup. */
export function checkReceiptStock(
  lines: LinkedLine[],
  items: ReceiptStockItem[],
): string | null {
  const short: string[] = []
  for (const [id, qty] of sumLinkedQty(lines)) {
    const item = items.find((i) => i.id === id)
    if (!item || item.archived_at) {
      return 'Barang pada nota tidak ditemukan atau sudah diarsipkan'
    }
    if (qty > Number(item.stock)) {
      short.push(
        `${item.name} (tersedia ${item.stock} ${item.unit}, diminta ${qty} ${item.unit})`,
      )
    }
  }
  return short.length > 0 ? `Stok tidak mencukupi: ${short.sort().join(', ')}` : null
}

// ---------- Laba kotor per barang ----------

export interface ItemProfitRow {
  itemId: string
  qty: number
  revenue: number
  cost: number
  profit: number
  isEstimate: boolean
}

/**
 * Laba kotor per barang dari nota aktif (lunas maupun belum) pada rentang tanggal.
 * Penjualan = setelah diskon nota (dibagi sebanding nilai baris), tanpa PPN.
 */
export function calcItemProfit(
  receipts: Receipt[],
  fromISO: string,
  toISO: string,
): ItemProfitRow[] {
  const rows = new Map<string, ItemProfitRow>()
  for (const r of receipts) {
    if (r.voided_at || r.date < fromISO || r.date > toISO) continue
    const amounts = r.items.map((it) => Math.round(it.qty * it.unit_price))
    const subtotal = amounts.reduce((a, b) => a + b, 0)
    r.items.forEach((it, i) => {
      if (!it.item_id) return
      const row = rows.get(it.item_id) ?? {
        itemId: it.item_id,
        qty: 0,
        revenue: 0,
        cost: 0,
        profit: 0,
        isEstimate: false,
      }
      row.qty = roundQty(row.qty + it.qty)
      row.revenue += amounts[i] - (subtotal > 0 ? (amounts[i] / subtotal) * r.discount : 0)
      row.cost += it.qty * (it.unit_cost ?? 0)
      row.isEstimate = row.isEstimate || Boolean(it.cost_is_estimate)
      rows.set(it.item_id, row)
    })
  }
  return [...rows.values()]
    .map((r) => {
      const revenue = Math.round(r.revenue)
      const cost = Math.round(r.cost)
      return { ...r, revenue, cost, profit: revenue - cost }
    })
    .sort((a, b) => b.profit - a.profit)
}

// ---------- Titik pesan ulang ----------

const USAGE_WINDOW_DAYS = 90
const USAGE_MIN_DAYS = 30

export interface ReorderPlan {
  /** Pesan lagi saat stok + pesanan di jalan <= angka ini; 0 = tidak dipantau. */
  point: number
  source: 'usage' | 'minimum' | 'off'
  stock: number
  minStock: number
  /** Sisa PO aktif yang belum datang. */
  onOrder: number
  available: number
  /** Jumlah hari catatan pemakaian (maksimal 90). */
  usageDays: number
  avgDaily: number
  leadDays: number | null
}

export interface ReorderInput {
  items: ProcItem[]
  receipts: Receipt[]
  stockMovements: StockMovement[]
  pos: PurchaseOrder[]
  grns: GoodsReceipt[]
  vendorPrices: VendorPrice[]
  today: string
}

/** Lama kirim dari vendor PO terakhir; bila tidak ada, yang terlama di daftar harga. */
function findLeadDays(itemId: string, pos: PurchaseOrder[], prices: VendorPrice[]): number | null {
  const own = prices.filter((p) => p.item_id === itemId)
  const lastPo = pos
    .filter((p) => p.item_id === itemId && !p.voided_at)
    .sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at))[0]
  const fromLast = own.find((p) => p.vendor_id === lastPo?.vendor_id)
  if (fromLast) return fromLast.lead_days
  return own.length > 0 ? Math.max(...own.map((p) => p.lead_days)) : null
}

/**
 * Satu-satunya hitungan pesan ulang, dipakai label di Barang, Ringkasan Pengadaan,
 * dan jumlah saran di Permintaan:
 * titik pesan ulang = pemakaian harian x lama kirim + stok minimum (sebagai stok pengaman).
 */
export function calcReorderPlans(input: ReorderInput): Map<string, ReorderPlan> {
  const { items, receipts, stockMovements, pos, grns, vendorPrices, today } = input
  const windowStart = shiftDateISO(today, 1 - USAGE_WINDOW_DAYS)
  const usage = new Map<string, { first: string; qty: number }>()
  const addUsage = (itemId: string, date: string, qty: number) => {
    if (date > today) return
    const u = usage.get(itemId) ?? { first: date, qty: 0 }
    if (date < u.first) u.first = date
    if (date >= windowStart) u.qty += qty
    usage.set(itemId, u)
  }
  for (const r of receipts) {
    if (r.voided_at) continue
    for (const it of r.items) if (it.item_id) addUsage(it.item_id, r.date, it.qty)
  }
  for (const m of stockMovements) {
    if (m.voided_at || m.movement_type !== 'out' || m.reason_code === 'damaged') continue
    addUsage(m.item_id, m.date, Number(m.qty))
  }

  const plans = new Map<string, ReorderPlan>()
  for (const item of items) {
    const stock = Number(item.stock) || 0
    const minStock = Number(item.min_stock) || 0
    const onOrder = roundQty(
      pos
        .filter((p) => p.item_id === item.id && !p.voided_at && !p.closed_short)
        .reduce(
          (sum, p) => sum + Math.max(0, Number(p.qty_ordered) - getPoReceivedQty(p.id, grns)),
          0,
        ),
    )
    const u = usage.get(item.id)
    const usageDays = u
      ? Math.min(
          USAGE_WINDOW_DAYS,
          Math.round((Date.parse(today) - Date.parse(u.first)) / 86_400_000) + 1,
        )
      : 0
    const avgDaily = u && usageDays > 0 ? u.qty / usageDays : 0
    const leadDays = findLeadDays(item.id, pos, vendorPrices)
    const byUsage = usageDays >= USAGE_MIN_DAYS && leadDays !== null
    const source = minStock <= 0 ? 'off' : byUsage ? 'usage' : 'minimum'
    plans.set(item.id, {
      point:
        source === 'usage'
          ? Math.ceil(roundQty(avgDaily * (leadDays ?? 0) + minStock))
          : Math.max(0, minStock),
      source,
      stock,
      minStock,
      onOrder,
      available: roundQty(stock + onOrder),
      usageDays,
      avgDaily,
      leadDays,
    })
  }
  return plans
}

export function isItemLowStock(
  item: Pick<ProcItem, 'archived_at'>,
  plan: Pick<ReorderPlan, 'point' | 'available'> | undefined,
): boolean {
  return Boolean(plan) && !item.archived_at && plan!.point > 0 && plan!.available <= plan!.point
}

export function getLowStockItems(
  items: ProcItem[],
  plans: Map<string, ReorderPlan>,
): ProcItem[] {
  const ratio = (it: ProcItem) => plans.get(it.id)!.available / plans.get(it.id)!.point
  const deficit = (it: ProcItem) => plans.get(it.id)!.point - plans.get(it.id)!.available
  return items
    .filter((it) => isItemLowStock(it, plans.get(it.id)))
    .sort(
      (a, b) =>
        ratio(a) - ratio(b) || deficit(b) - deficit(a) || a.name.localeCompare(b.name, 'id'),
    )
}

/** Saran jumlah pesan: mengisi sampai 2x titik pesan ulang, dikurangi stok dan pesanan di jalan. */
export function getSuggestedReorderQty(
  plan: Pick<ReorderPlan, 'point' | 'available'> | undefined,
): number {
  if (!plan || plan.point <= 0) return 1
  return Math.max(1, Math.ceil(roundQty(plan.point * 2 - plan.available)))
}

/** Asal angka titik pesan ulang dalam bahasa sederhana. */
export function describeReorderPlan(plan: ReorderPlan, unit: string): string {
  if (plan.source === 'off') return 'Tidak dipantau karena stok minimum 0.'
  const fmt = (n: number) => n.toLocaleString('id-ID', { maximumFractionDigits: 2 })
  const incoming =
    plan.onOrder > 0 ? ` Sedang dipesan ${fmt(plan.onOrder)} ${unit}, ikut dihitung.` : ''
  if (plan.source === 'usage') {
    return `Pemakaian ${fmt(plan.avgDaily)} ${unit}/hari (catatan ${plan.usageDays} hari) x lama kirim ${plan.leadDays} hari + stok minimum ${fmt(plan.minStock)} ${unit}, dibulatkan ke atas.${incoming}`
  }
  const why =
    plan.usageDays < USAGE_MIN_DAYS
      ? `catatan pemakaian baru ${plan.usageDays} hari (perlu ${USAGE_MIN_DAYS})`
      : 'lama kirim vendor belum diisi'
  return `Memakai stok minimum karena ${why}.${incoming}`
}
