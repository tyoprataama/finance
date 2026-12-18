import { useMemo, useState } from 'react'
import {
  ArrowDownRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Wallet,
} from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { monthKey, resolveOpening } from '@/utils/balance'
import { formatPaymentMethod } from '@/utils/receipt'
import {
  fmtIn,
  fmtNet,
  fmtOut,
  formatDateShortID,
  formatDayFullID,
  formatIDR,
  formatNominalDraft,
  groupThousands,
  MONTHS_ID,
  monthEndISO,
  monthLabel,
  monthStartISO,
  parseNominalInput,
  todayISO,
} from '@/utils/format'
import type { Category, Transaction, TxType } from '@/types'
import SummaryCards from '@/components/SummaryCards'
import TransactionForm from '@/components/TransactionForm'
import { TransactionsSkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn, FadeItem, FadeStagger } from '@/components/FadeUp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

type TypeFilter = 'all' | TxType
type SearchScope = 'all' | 'month'

const ALL_VALUE = '__all__'
const NONE_VALUE = '__none__'

function DailyTotals({ items }: { items: Transaction[] }) {
  const active = items.filter((t) => !t.voided_at)
  // Satu transaksi sehari: totalnya sama dengan barisnya, jadi tidak diulang
  if (active.length < 2) return null
  const incomeTotal = active
    .filter((t) => t.type === 'income')
    .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0)
  const expenseTotal = active
    .filter((t) => t.type === 'expense')
    .reduce((sum, t) => sum + Math.abs(Number(t.amount) || 0), 0)

  return (
    <div className="flex items-center gap-3 text-xs tabular-nums">
      {incomeTotal > 0 && (
        <span className="text-income-foreground">{fmtIn(incomeTotal)}</span>
      )}
      {expenseTotal > 0 && (
        <span className="text-expense-foreground">{fmtOut(expenseTotal)}</span>
      )}
    </div>
  )
}

/** Judul ringkas untuk daftar. Catatan lengkap tetap ada di dialog transaksi. */
function txTitle(t: Transaction): string {
  return (t.note ?? '')
    .replace(t.counterparty ? ` (${t.counterparty})` : '', '')
    .replace(/ · [A-Z]{3} [\d.,]+ x kurs [\d.,]+$/, '')
    .trim()
}

function TransactionRowButton({
  t,
  cat,
  onEdit,
}: {
  t: Transaction
  cat?: Category | null
  onEdit: (t: Transaction) => void
}) {
  const income = t.type === 'income'
  const voided = Boolean(t.voided_at)
  const catName = cat?.name ?? 'Tanpa Kategori'
  const title = txTitle(t)

  return (
    <Button
      type="button"
      variant="ghost"
      onClick={() => onEdit(t)}
      className={`h-auto w-full items-center justify-start gap-3 rounded-none px-4 py-3 text-left font-normal whitespace-normal ${
        voided ? 'opacity-60' : ''
      }`}
    >
      <span
        className={`grid h-9 w-9 shrink-0 place-items-center rounded-full ${
          income
            ? 'bg-income-muted text-income-foreground'
            : 'bg-expense-muted text-expense-foreground'
        }`}
      >
        {income ? (
          <ArrowUpRight className="h-4 w-4" />
        ) : (
          <ArrowDownRight className="h-4 w-4" />
        )}
      </span>

      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-1 md:grid-cols-[minmax(0,1fr)_5rem_8rem] md:items-center">
        <p
          title={t.note ?? undefined}
          className={`line-clamp-2 break-words text-sm leading-snug text-foreground md:line-clamp-1 ${
            voided ? 'line-through' : ''
          }`}
        >
          {title || catName}
        </p>
        <span className="hidden text-xs text-muted-foreground md:row-span-2 md:block">
          {t.payment_method && formatPaymentMethod(t.payment_method)}
        </span>
        <span
          className={`whitespace-nowrap text-right text-sm font-semibold leading-snug tabular-nums md:row-span-2 ${
            voided ? 'line-through' : ''
          } ${income ? 'text-income-foreground' : 'text-expense-foreground'}`}
        >
          {income ? fmtIn(Number(t.amount)) : fmtOut(Number(t.amount))}
        </span>
        <p className="col-span-2 flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground md:col-span-1">
          <span
            className="h-2 w-2 shrink-0 rounded-full"
            style={{ backgroundColor: cat?.color ?? '#7D7A75' }}
          />
          <span className="truncate">
            {[voided && 'Dibatalkan', catName, t.counterparty].filter(Boolean).join(' · ')}
          </span>
        </p>
      </div>
    </Button>
  )
}

const now = new Date()

export default function TransactionsPage() {
  const {
    transactions,
    activeTransactions,
    categories,
    activeCategories,
    overrides,
    receipts,
    poByTxId,
    isBusiness,
    noteSuggestions,
    loading,
    error,
    reloadAll,
    addTransaction,
    updateTransaction,
    voidTransaction,
    setOverride,
  } = useFinanceData()

  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Transaction | null>(null)
  const [year, setYear] = useState<number>(now.getFullYear())
  const [month, setMonth] = useState<number>(now.getMonth())
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all')
  const [categoryFilter, setCategoryFilter] = useState<string>(ALL_VALUE)
  const [search, setSearch] = useState('')
  const [searchScope, setSearchScope] = useState<SearchScope>('all')
  const [sideKind, setSideKind] = useState<TxType>('expense')
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(20)

  // Modal saldo awal
  const [openingOpen, setOpeningOpen] = useState(false)
  const [openingRaw, setOpeningRaw] = useState('')
  const [openingErr, setOpeningErr] = useState<string | null>(null)
  const [savingOpening, setSavingOpening] = useState(false)

  const catMap = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  )

  const start = monthStartISO(year, month)
  const end = monthEndISO(year, month)
  const label = monthLabel(year, month)

  const years = useMemo(() => {
    const set = new Set<number>([now.getFullYear()])
    transactions.forEach((t) => set.add(Number(t.date.slice(0, 4))))
    return Array.from(set).sort((a, b) => b - a)
  }, [transactions])

  const { opening, isOverride } = useMemo(
    () => resolveOpening(activeTransactions, overrides, year, month),
    [activeTransactions, overrides, year, month],
  )

  // Semua baris di bulan terpilih (termasuk yang dibatalkan untuk riwayat)
  const monthAllTx = useMemo(
    () => transactions.filter((t) => t.date >= start && t.date <= end),
    [transactions, start, end],
  )
  // Baris aktif di bulan terpilih untuk total & grafik kategori
  const monthActiveTx = useMemo(
    () => monthAllTx.filter((t) => !t.voided_at),
    [monthAllTx],
  )

  const monthIncome = monthActiveTx
    .filter((t) => t.type === 'income')
    .reduce((s, t) => s + Number(t.amount), 0)
  const monthExpense = monthActiveTx
    .filter((t) => t.type === 'expense')
    .reduce((s, t) => s + Number(t.amount), 0)
  const incomeWithCarry = monthIncome + opening

  const sideRows = useMemo(() => {
    const map = new Map<string, { value: number; count: number }>()
    monthActiveTx
      .filter((t) => t.type === sideKind)
      .forEach((t) => {
        const key = t.category_id ?? NONE_VALUE
        const cur = map.get(key) ?? { value: 0, count: 0 }
        cur.value += Number(t.amount)
        cur.count += 1
        map.set(key, cur)
      })
    return [...map.entries()]
      .map(([catId, v]) => {
        const cat = catId === NONE_VALUE ? null : catMap.get(catId)
        return {
          catId,
          name: cat?.name ?? 'Tanpa Kategori',
          color: cat?.color ?? '#7D7A75',
          value: v.value,
          count: v.count,
        }
      })
      .sort((a, b) => b.value - a.value)
  }, [monthActiveTx, catMap, sideKind])

  const sideTotal = sideRows.reduce((s, r) => s + r.value, 0)
  const sideMax = sideRows[0]?.value || 1

  const selectedSlice = useMemo(() => {
    if (categoryFilter === ALL_VALUE) return null
    return sideRows.find((d) => d.catId === categoryFilter) ?? null
  }, [sideRows, categoryFilter])

  const selectedAllTime = useMemo(() => {
    if (categoryFilter === ALL_VALUE) return { total: 0, count: 0 }
    let total = 0
    let count = 0
    activeTransactions.forEach((t) => {
      if (t.type !== sideKind) return
      const key = t.category_id ?? NONE_VALUE
      if (key !== categoryFilter) return
      total += Number(t.amount)
      count += 1
    })
    return { total, count }
  }, [activeTransactions, categoryFilter, sideKind])

  const filteredMonth = useMemo(() => {
    return monthAllTx
      .filter((t) => {
        if (typeFilter !== 'all' && t.type !== typeFilter) return false
        if (categoryFilter !== ALL_VALUE) {
          if (categoryFilter === NONE_VALUE && t.category_id) return false
          if (categoryFilter !== NONE_VALUE && t.category_id !== categoryFilter)
            return false
        }
        if (search.trim()) {
          const q = search.toLowerCase()
          const cat = t.category_id
            ? (catMap.get(t.category_id)?.name ?? '')
            : ''
          const hay = `${t.note ?? ''} ${t.counterparty ?? ''} ${cat}`.toLowerCase()
          if (!hay.includes(q)) return false
        }
        return true
      })
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  }, [monthAllTx, typeFilter, categoryFilter, search, catMap])

  const totalPages = Math.max(1, Math.ceil(filteredMonth.length / perPage))
  const safePage = Math.min(page, totalPages)
  const pageStartIdx = (safePage - 1) * perPage
  const pageItems = filteredMonth.slice(pageStartIdx, pageStartIdx + perPage)

  const groups = useMemo(() => {
    const map = new Map<string, Transaction[]>()
    pageItems.forEach((t) => {
      const arr = map.get(t.date) ?? []
      arr.push(t)
      map.set(t.date, arr)
    })
    return Array.from(map.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1))
  }, [pageItems])

  // Pencarian lintas waktu (total hanya hitung yang aktif, baris tampil semua)
  const query = search.trim().toLowerCase()
  const globalSearchActive = query.length > 0 && searchScope === 'all'

  const globalSearch = useMemo(() => {
    if (!query) {
      return {
        rows: [] as Transaction[],
        groups: [] as Array<[string, Transaction[]]>,
        byCat: [] as Array<{
          catId: string
          name: string
          color: string
          total: number
          count: number
        }>,
        income: 0,
        expense: 0,
        first: '',
        last: '',
      }
    }
    const rows = transactions
      .filter((t) => {
        if (typeFilter !== 'all' && t.type !== typeFilter) return false
        if (categoryFilter !== ALL_VALUE) {
          if (categoryFilter === NONE_VALUE && t.category_id) return false
          if (categoryFilter !== NONE_VALUE && t.category_id !== categoryFilter)
            return false
        }
        const catName = t.category_id
          ? (catMap.get(t.category_id)?.name ?? '')
          : 'Tanpa Kategori'
        const hay = `${t.note ?? ''} ${t.counterparty ?? ''} ${catName}`.toLowerCase()
        return hay.includes(query)
      })
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))

    let income = 0
    let expense = 0
    const catAgg = new Map<string, { total: number; count: number }>()
    const dateMap = new Map<string, Transaction[]>()

    rows.forEach((t) => {
      const amount = Number(t.amount)
      if (!t.voided_at) {
        if (t.type === 'income') income += amount
        else expense += amount
        const key = t.category_id ?? NONE_VALUE
        const cur = catAgg.get(key) ?? { total: 0, count: 0 }
        cur.total += amount
        cur.count += 1
        catAgg.set(key, cur)
      }
      const arr = dateMap.get(t.date) ?? []
      arr.push(t)
      dateMap.set(t.date, arr)
    })

    const byCat = [...catAgg.entries()]
      .map(([catId, v]) => {
        const cat = catId === NONE_VALUE ? null : catMap.get(catId)
        return {
          catId,
          name: cat?.name ?? 'Tanpa Kategori',
          color: cat?.color ?? '#7D7A75',
          total: v.total,
          count: v.count,
        }
      })
      .sort((a, b) => b.total - a.total)

    const dates = rows.map((t) => t.date).sort()
    return {
      rows,
      groups: [...dateMap.entries()].sort((a, b) => (a[0] < b[0] ? 1 : -1)),
      byCat,
      income,
      expense,
      first: dates[0] ?? '',
      last: dates[dates.length - 1] ?? '',
    }
  }, [query, transactions, typeFilter, categoryFilter, catMap])

  const linkedReceiptNumber = useMemo(() => {
    if (!editing) return null
    const found = receipts.find(
      (r) => r.transaction_id === editing.id && !r.voided_at,
    )
    return found?.number ?? null
  }, [editing, receipts])

  const linkedPoNumber = useMemo(() => {
    if (!editing) return null
    return poByTxId[editing.id] ?? null
  }, [editing, poByTxId])

  function goPrev() {
    setPage(1)
    if (month === 0) {
      setMonth(11)
      setYear((y) => y - 1)
    } else setMonth((m) => m - 1)
  }

  function goNext() {
    setPage(1)
    if (month === 11) {
      setMonth(0)
      setYear((y) => y + 1)
    } else setMonth((m) => m + 1)
  }

  const isCurrentMonth =
    year === now.getFullYear() && month === now.getMonth()
  const defaultDate = isCurrentMonth ? todayISO() : start

  function closeModal() {
    setOpen(false)
    setEditing(null)
  }

  function handleEdit(t: Transaction) {
    setEditing(t)
    setOpen(true)
  }

  async function handleVoidEditing(reason: string) {
    if (!editing) return
    const hadLinked = linkedReceiptNumber
    const hadPo = linkedPoNumber
    const cutStock = receipts.some(
      (r) => r.transaction_id === editing.id && r.items.some((it) => it.item_id),
    )
    const err = await voidTransaction(editing.id, reason)
    if (err) {
      toast.error(err)
      return
    }
    closeModal()
    toast.success(
      hadLinked
        ? `Transaksi dibatalkan; nota ${hadLinked} kembali Belum lunas.${cutStock ? ' Stok belum kembali; batalkan Notanya bila barang dikembalikan.' : ''}`
        : hadPo
          ? `Transaksi dibatalkan; ${hadPo} kembali siap dibayar.`
          : 'Transaksi dibatalkan.',
    )
  }

  function startEditOpening() {
    setOpeningRaw(groupThousands(String(Math.max(0, Math.round(opening)))))
    setOpeningErr(null)
    setOpeningOpen(true)
  }

  async function saveOpening() {
    const parsed = parseNominalInput(openingRaw || '0', true)
    if (!parsed.valid) {
      setOpeningErr(parsed.error ?? 'Nominal tidak valid.')
      return
    }
    setSavingOpening(true)
    setOpeningErr(null)
    try {
      const err = await setOverride(monthKey(year, month), parsed.value)
      if (err) {
        setOpeningErr(err)
        toast.error(err)
        return
      }
      setOpeningOpen(false)
      toast.success('Saldo awal diperbarui.')
    } finally {
      setSavingOpening(false)
    }
  }

  async function resetOpening() {
    setSavingOpening(true)
    setOpeningErr(null)
    try {
      const err = await setOverride(monthKey(year, month), null)
      if (err) {
        setOpeningErr(err)
        toast.error(err)
        return
      }
      setOpeningOpen(false)
      toast.success('Saldo awal kembali otomatis.')
    } finally {
      setSavingOpening(false)
    }
  }

  if (loading) return <TransactionsSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reloadAll()} />

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="hidden text-[22px] font-bold md:block">
          Transaksi
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={goPrev}
              aria-label="Bulan sebelumnya"
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Select
              value={String(month)}
              onValueChange={(v) => {
                setMonth(Number(v))
                setPage(1)
              }}
            >
              <SelectTrigger className="w-[124px] bg-card font-medium">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {MONTHS_ID.map((m, i) => (
                  <SelectItem key={m} value={String(i)}>
                    {m}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select
              value={String(year)}
              onValueChange={(v) => {
                setYear(Number(v))
                setPage(1)
              }}
            >
              <SelectTrigger className="w-[88px] bg-card font-medium">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {years.map((y) => (
                  <SelectItem key={y} value={String(y)}>
                    {y}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={goNext}
              aria-label="Bulan berikutnya"
            >
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>

          {!isCurrentMonth && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => {
                setYear(now.getFullYear())
                setMonth(now.getMonth())
                setPage(1)
              }}
            >
              Bulan ini
            </Button>
          )}

          <Button
            type="button"
            onClick={() => {
              setEditing(null)
              setOpen(true)
            }}
            className="ml-auto md:ml-0"
          >
            <Plus className="h-4 w-4" />
            Tambah transaksi
          </Button>
        </div>
      </FadeIn>

      <SummaryCards
        income={incomeWithCarry}
        expense={monthExpense}
        balanceLabel="Saldo akhir"
        mobileHeaderLabel={`Saldo ${label}`}
        incomeNote={
          opening !== 0
            ? `Termasuk saldo awal ${formatIDR(opening)}`
            : undefined
        }
      />

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 space-y-3">
          <Card className="p-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="relative min-w-0 flex-1 sm:min-w-[200px]">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input
                  type="search"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value)
                    setPage(1)
                  }}
                  placeholder="Cari catatan, pihak, atau kategori..."
                  aria-label="Cari transaksi"
                  className="pl-9"
                />
              </div>

              <Tabs
                value={searchScope}
                onValueChange={(v) => setSearchScope(v as SearchScope)}
              >
                <TabsList className="grid w-full grid-cols-2 sm:w-auto">
                  <TabsTrigger value="all">Semua waktu</TabsTrigger>
                  <TabsTrigger value="month">Bulan ini</TabsTrigger>
                </TabsList>
              </Tabs>

              <Select
                value={typeFilter}
                onValueChange={(v) => {
                  setTypeFilter(v as TypeFilter)
                  setPage(1)
                }}
              >
                <SelectTrigger className="w-full sm:w-[140px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">Semua tipe</SelectItem>
                  <SelectItem value="expense">Pengeluaran</SelectItem>
                  <SelectItem value="income">Pemasukan</SelectItem>
                </SelectContent>
              </Select>

              <Select
                value={categoryFilter}
                onValueChange={(v) => {
                  setCategoryFilter(v)
                  setPage(1)
                }}
              >
                <SelectTrigger className="w-full sm:w-[160px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_VALUE}>Semua kategori</SelectItem>
                  <SelectItem value={NONE_VALUE}>Tanpa Kategori</SelectItem>
                  {categories.map((c) => (
                    <SelectItem key={c.id} value={c.id}>
                      {c.name}
                      {c.archived_at ? ' (Arsip)' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </Card>

          {globalSearchActive ? (
            <div className="space-y-4">
              <Card className="space-y-3 p-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-semibold">
                      Hasil pencarian “{search.trim()}”
                    </h2>
                    <p className="text-xs text-muted-foreground">
                      {globalSearch.rows.length} transaksi dari seluruh data
                      {globalSearch.rows.length > 0 &&
                        ` · ${formatDateShortID(globalSearch.first)} s.d. ${formatDateShortID(globalSearch.last)}`}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => setSearch('')}
                  >
                    Bersihkan
                  </Button>
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5">
                    <p className="text-xs text-muted-foreground">
                      Pengeluaran (semua waktu)
                    </p>
                    <p className="mt-0.5 text-sm font-bold tabular-nums text-expense-foreground">
                      {fmtOut(globalSearch.expense)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5">
                    <p className="text-xs text-muted-foreground">
                      Pemasukan (semua waktu)
                    </p>
                    <p className="mt-0.5 text-sm font-bold tabular-nums text-income-foreground">
                      {fmtIn(globalSearch.income)}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/40 px-3 py-2.5">
                    <p className="text-xs text-muted-foreground">Selisih</p>
                    <p
                      className={`mt-0.5 text-sm font-bold tabular-nums ${
                        globalSearch.income - globalSearch.expense >= 0
                          ? 'text-income-foreground'
                          : 'text-expense-foreground'
                      }`}
                    >
                      {fmtNet(globalSearch.income - globalSearch.expense)}
                    </p>
                  </div>
                </div>

                {globalSearch.byCat.length > 1 && (
                  <div className="overflow-hidden rounded-lg border border-border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Kategori</TableHead>
                          <TableHead className="text-right">Jumlah</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {globalSearch.byCat.map((c) => (
                          <TableRow key={c.catId}>
                            <TableCell>
                              <span className="flex items-center gap-2 font-medium">
                                <span
                                  className="h-2 w-2 shrink-0 rounded-full"
                                  style={{ backgroundColor: c.color }}
                                />
                                {c.name}
                              </span>
                            </TableCell>
                            <TableCell className="text-right tabular-nums text-muted-foreground">
                              {c.count}
                            </TableCell>
                            <TableCell className="text-right font-semibold tabular-nums">
                              {formatIDR(c.total)}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                )}
              </Card>

              {globalSearch.groups.length === 0 ? (
                <Card className="p-10 text-center text-sm text-muted-foreground">
                  Tidak ada transaksi yang cocok dengan “{search.trim()}”.
                </Card>
              ) : (
                <FadeStagger className="space-y-3">
                  {globalSearch.groups.map(([date, items], idx) => (
                    <FadeItem key={date} index={idx} className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                        <span className="text-xs font-semibold text-muted-foreground">
                          {formatDayFullID(date)}
                        </span>
                        <DailyTotals items={items} />
                      </div>
                      <Card className="divide-y divide-border overflow-hidden">
                        {items.map((t) => (
                          <TransactionRowButton
                            key={t.id}
                            t={t}
                            cat={
                              t.category_id
                                ? catMap.get(t.category_id)
                                : undefined
                            }
                            onEdit={handleEdit}
                          />
                        ))}
                      </Card>
                    </FadeItem>
                  ))}
                </FadeStagger>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {groups.length === 0 ? (
                <Card className="flex flex-col items-center justify-center gap-2 p-10 text-center">
                  <p className="text-sm font-semibold">
                    Tidak ada transaksi di {label}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {search ||
                    typeFilter !== 'all' ||
                    categoryFilter !== ALL_VALUE
                      ? 'Coba ubah kata kunci atau filter.'
                      : 'Tambahkan transaksi baru atau pilih bulan lain di atas.'}
                  </p>
                </Card>
              ) : (
                <FadeStagger className="space-y-3">
                  {groups.map(([date, items], idx) => (
                    <FadeItem key={date} index={idx} className="space-y-1.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                        <span className="text-xs font-semibold text-muted-foreground">
                          {formatDayFullID(date)}
                        </span>
                        <DailyTotals items={items} />
                      </div>
                      <Card className="divide-y divide-border overflow-hidden">
                        {items.map((t) => (
                          <TransactionRowButton
                            key={t.id}
                            t={t}
                            cat={
                              t.category_id
                                ? catMap.get(t.category_id)
                                : undefined
                            }
                            onEdit={handleEdit}
                          />
                        ))}
                      </Card>
                    </FadeItem>
                  ))}
                </FadeStagger>
              )}

              {filteredMonth.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="flex items-center gap-2 text-xs text-muted-foreground">
                    <span>
                      {pageStartIdx + 1}–
                      {Math.min(pageStartIdx + perPage, filteredMonth.length)}{' '}
                      dari {filteredMonth.length}
                    </span>
                    <Select
                      value={String(perPage)}
                      onValueChange={(v) => {
                        setPerPage(Number(v))
                        setPage(1)
                      }}
                    >
                      <SelectTrigger className="h-8 w-[84px] text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {[10, 20, 50].map((n) => (
                          <SelectItem key={n} value={String(n)}>
                            {n}/hal
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex items-center gap-1.5">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={safePage <= 1}
                      onClick={() => setPage((p) => Math.max(1, p - 1))}
                    >
                      Sebelumnya
                    </Button>
                    <span className="px-2 text-xs font-medium tabular-nums text-muted-foreground">
                      {safePage} / {totalPages}
                    </span>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={safePage >= totalPages}
                      onClick={() =>
                        setPage((p) => Math.min(totalPages, p + 1))
                      }
                    >
                      Berikutnya
                    </Button>
                  </div>
                </div>
              )}

              <Card className="flex flex-wrap items-center gap-3 border-primary/25 bg-secondary/40 p-3.5">
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                  <Wallet className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium">
                      Saldo awal (sisa bulan lalu)
                    </p>
                    <Badge variant={isOverride ? 'default' : 'outline'}>
                      {isOverride ? 'Manual' : 'Otomatis'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    {isOverride
                      ? `Nilai diatur manual untuk ${label}.`
                      : `Otomatis dari akumulasi transaksi sebelum ${label}.`}
                  </p>
                </div>
                <span className="text-sm font-semibold tabular-nums text-primary">
                  {formatIDR(opening)}
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  onClick={startEditOpening}
                  aria-label="Ubah saldo awal"
                >
                  <Pencil className="h-4 w-4" />
                </Button>
              </Card>
            </div>
          )}
        </div>

        <aside className="h-fit space-y-3">
          <Card>
            <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 pb-3">
              <CardTitle className="text-base font-semibold">
                Kategori
              </CardTitle>
              <Tabs
                value={sideKind}
                onValueChange={(v) => setSideKind(v as TxType)}
              >
                <TabsList>
                  <TabsTrigger value="expense">Keluar</TabsTrigger>
                  <TabsTrigger value="income">Masuk</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardHeader>
            <CardContent className="space-y-3">
              {sideRows.length === 0 ? (
                <p className="py-6 text-center text-sm text-muted-foreground">
                  Belum ada transaksi.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {sideRows.map((r) => {
                    const active = categoryFilter === r.catId
                    const wPct = Math.round((r.value / sideMax) * 100)
                    return (
                      <Button
                        key={r.catId}
                        type="button"
                        variant={active ? 'secondary' : 'ghost'}
                        onClick={() => {
                          if (active) {
                            setCategoryFilter(ALL_VALUE)
                            setTypeFilter('all')
                          } else {
                            setTypeFilter(sideKind)
                            setCategoryFilter(r.catId)
                          }
                          setPage(1)
                        }}
                        className="h-auto w-full flex-col items-stretch gap-1.5 px-2.5 py-2 text-left font-normal"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: r.color }}
                            />
                            <span className="truncate">{r.name}</span>
                          </span>
                          <span className="shrink-0 font-semibold tabular-nums">
                            {sideKind === 'income'
                              ? fmtIn(r.value)
                              : fmtOut(r.value)}
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${wPct}%`,
                              backgroundColor:
                                sideKind === 'income'
                                  ? 'hsl(var(--income))'
                                  : 'hsl(var(--expense))',
                            }}
                          />
                        </div>
                      </Button>
                    )
                  })}
                </div>
              )}

              {selectedSlice && (
                <div className="space-y-2 rounded-lg border border-primary/25 bg-secondary/40 p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">
                      {selectedSlice.name}
                    </span>
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      onClick={() => {
                        setCategoryFilter(ALL_VALUE)
                        setTypeFilter('all')
                      }}
                      className="h-auto p-0 text-xs"
                    >
                      Hapus filter
                    </Button>
                  </div>
                  <p className="text-muted-foreground">
                    {label}: {selectedSlice.count} transaksi (
                    {sideTotal > 0
                      ? Math.round((selectedSlice.value / sideTotal) * 100)
                      : 0}
                    %) · <b>{formatIDR(selectedSlice.value)}</b>
                  </p>
                  <p className="text-muted-foreground">
                    Sepanjang waktu ({selectedAllTime.count} transaksi):{' '}
                    <b>{formatIDR(selectedAllTime.total)}</b>
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>

      <Dialog
        open={open}
        onOpenChange={(v) => {
          if (!v) closeModal()
          else setOpen(true)
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editing ? 'Edit Transaksi' : 'Tambah Transaksi'}
            </DialogTitle>
            <DialogDescription>
              {editing
                ? 'Perbarui nominal, kategori, tanggal, atau batalkan transaksi.'
                : 'Catat pemasukan atau pengeluaran baru.'}
            </DialogDescription>
          </DialogHeader>
          <TransactionForm
            key={editing?.id ?? 'new-tx'}
            categories={activeCategories}
            allCategories={categories}
            initial={editing}
            defaultDate={defaultDate}
            isBusiness={isBusiness}
            linkedReceiptNumber={linkedReceiptNumber}
            linkedPoNumber={linkedPoNumber}
            noteSuggestions={noteSuggestions}
            onSubmit={(input) =>
              editing
                ? updateTransaction(editing.id, input)
                : addTransaction(input)
            }
            onDone={() => {
              const wasEdit = Boolean(editing)
              closeModal()
              toast.success(
                wasEdit ? 'Transaksi diperbarui.' : 'Transaksi ditambahkan.',
              )
            }}
            onVoid={editing ? handleVoidEditing : undefined}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={openingOpen} onOpenChange={setOpeningOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Saldo awal ({label})</DialogTitle>
            <DialogDescription>
              Sisa bulan sebelumnya yang ikut dihitung ke saldo akhir bulan
              ini.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="op-amt">Nominal (Rp)</Label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
                  Rp
                </span>
                <Input
                  id="op-amt"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={openingRaw}
                  onChange={(e) => {
                    setOpeningRaw(formatNominalDraft(e.target.value))
                    if (openingErr) setOpeningErr(null)
                  }}
                  placeholder="0"
                  aria-invalid={Boolean(openingErr)}
                  className="pl-9 font-medium tabular-nums"
                />
              </div>
              {openingErr && (
                <p className="text-xs font-medium text-expense-foreground">
                  {openingErr}
                </p>
              )}
            </div>
          </div>
          <DialogFooter className="gap-2 sm:justify-between">
            {isOverride ? (
              <Button
                type="button"
                variant="outline"
                onClick={resetOpening}
                disabled={savingOpening}
              >
                <RotateCcw className="h-4 w-4" />
                Otomatis
              </Button>
            ) : (
              <span />
            )}
            <div className="flex gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpeningOpen(false)}
              >
                Batal
              </Button>
              <Button
                type="button"
                onClick={saveOpening}
                disabled={savingOpening}
              >
                {savingOpening && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                Simpan
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
