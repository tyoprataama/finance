import type { Category, Transaction } from '../types'
import { formatDateID, monthLabel } from './format'

export interface ReportRow {
  date: string
  /** Tanggal YYYY-MM-DD (baris saldo awal: awal periode, bisa kosong). */
  iso: string
  typeLabel: string
  category: string
  note: string
  income: number
  expense: number
  balance: number
}

export interface CategoryTotal {
  name: string
  type: 'income' | 'expense'
  count: number
  total: number
  color: string
}

export interface ReportModel {
  appName: string
  title: string
  periodLabel: string
  generatedAt: string
  opening: number
  income: number
  incomeWithCarry: number
  expense: number
  net: number
  closing: number
  rows: ReportRow[]
  byCategory: CategoryTotal[]
}

interface BuildInput {
  transactions: Transaction[]
  categories: Category[]
  periodLabel: string
  opening: number
  overrides?: Record<string, number>
  startISO?: string
  endISO?: string
}

/** Build a shared report model consumed by the Excel/PDF/Word exporters. */
export function buildReport({
  transactions,
  categories,
  periodLabel,
  opening,
  overrides,
  startISO,
  endISO,
}: BuildInput): ReportModel {
  const catMap = new Map(categories.map((c) => [c.id, c]))

  const sorted = transactions
    .filter((t) => !t.voided_at)
    .sort((a, b) => {
      if (a.date !== b.date) return a.date < b.date ? -1 : 1
      return (a.created_at ?? '') < (b.created_at ?? '') ? -1 : 1
    })

  const startMonth = startISO?.slice(0, 7)
  const endMonth = endISO?.slice(0, 7)
  const midOverrideMonths =
    overrides && startMonth && endMonth
      ? Object.keys(overrides)
          .filter(
            (m) => m > startMonth && m <= endMonth && overrides[m] != null,
          )
          .sort()
      : []

  let running = opening
  let income = 0
  let expense = 0
  let totalAdjustments = 0
  const rows: ReportRow[] = []

  // Tampilkan sisa bulan lalu sebagai baris pertama (dihitung sebagai pemasukan)
  // agar total penjumlahan kolom di tabel sama persis dengan KPI/ringkasan.
  if (opening !== 0) {
    rows.push({
      date: 'Saldo awal',
      iso: startISO ?? '',
      typeLabel: '—',
      category: 'Sisa bulan lalu',
      note: 'Saldo dibawa dari periode sebelumnya',
      income: opening,
      expense: 0,
      balance: opening,
    })
  }

  let ovIdx = 0
  const applyOverrideMonth = (m: string) => {
    const targetBal = overrides![m]
    const delta = targetBal - running
    running = targetBal
    totalAdjustments += delta
    if (delta !== 0) {
      const y = Number(m.slice(0, 4))
      const m0 = Number(m.slice(5, 7)) - 1
      rows.push({
        date: formatDateID(`${m}-01`),
        iso: `${m}-01`,
        typeLabel: '—',
        category: 'Saldo awal manual',
        note: `Penyesuaian saldo awal ${monthLabel(y, m0)}`,
        income: delta,
        expense: 0,
        balance: running,
      })
    }
  }

  sorted.forEach((t) => {
    const txMonth = t.date.slice(0, 7)
    while (
      ovIdx < midOverrideMonths.length &&
      midOverrideMonths[ovIdx] <= txMonth
    ) {
      applyOverrideMonth(midOverrideMonths[ovIdx])
      ovIdx++
    }
    const amt = Number(t.amount)
    const isInc = t.type === 'income'
    if (isInc) {
      income += amt
      running += amt
    } else {
      expense += amt
      running -= amt
    }
    rows.push({
      date: formatDateID(t.date),
      iso: t.date,
      typeLabel: isInc ? 'Pemasukan' : 'Pengeluaran',
      category: t.category_id
        ? catMap.get(t.category_id)?.name ?? 'Tanpa kategori'
        : 'Tanpa kategori',
      note: t.note ?? '',
      income: isInc ? amt : 0,
      expense: isInc ? 0 : amt,
      balance: running,
    })
  })

  while (ovIdx < midOverrideMonths.length) {
    applyOverrideMonth(midOverrideMonths[ovIdx])
    ovIdx++
  }

  const effectiveOpening = opening + totalAdjustments

  const agg = new Map<string, CategoryTotal>()
  sorted.forEach((t) => {
    const cat = t.category_id ? catMap.get(t.category_id) : undefined
    const name = cat?.name ?? 'Tanpa kategori'
    const key = `${t.type}:${name}`
    const cur =
      agg.get(key) ??
      {
        name,
        type: t.type,
        count: 0,
        total: 0,
        color: cat?.color ?? '#7D7A75',
      }
    cur.count += 1
    cur.total += Number(t.amount)
    agg.set(key, cur)
  })
  const byCategory = [...agg.values()].sort((a, b) => {
    if (a.type !== b.type) return a.type === 'income' ? -1 : 1
    return b.total - a.total
  })

  return {
    appName: 'Keuanganku',
    title: 'Laporan Keuangan Pribadi',
    periodLabel,
    generatedAt: new Date().toLocaleString('id-ID'),
    opening: effectiveOpening,
    income,
    incomeWithCarry: effectiveOpening + income,
    expense,
    net: income - expense,
    closing: running,
    rows,
    byCategory,
  }
}
