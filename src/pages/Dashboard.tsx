import { useMemo, useState, type FormEvent } from 'react'
import { ChevronLeft, Loader2, Plus, TrendingUp } from 'lucide-react'
import { Area, AreaChart, XAxis, YAxis } from 'recharts'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { summarizeRangeBalance } from '@/utils/balance'
import {
  fmtIn,
  fmtNet,
  fmtOut,
  formatCompactIDR,
  formatDateShortID,
  formatIDR,
  formatNominalDraft,
  MONTHS_ID,
  MONTHS_SHORT_ID,
  niceAxisStep,
  parseNominalInput,
  shiftDateISO,
  todayISO,
} from '@/utils/format'
import type { Transaction, TxType } from '@/types'
import SummaryCards from '@/components/SummaryCards'
import TransactionForm from '@/components/TransactionForm'
import { DashboardSkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn, FadeTab } from '@/components/FadeUp'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig,
} from '@/components/ui/chart'

type RangeMode = 'month' | 'year' | 'all' | 'custom'
type Granularity = 'day' | 'month' | 'year'
type PieKind = 'expense' | 'income'
type ViewMode = 'chart' | 'table'

const ALL_CATEGORIES = '__all__'

function iso(d: Date): string {
  const y = d.getFullYear()
  const m = String(d.getMonth() + 1).padStart(2, '0')
  const day = String(d.getDate()).padStart(2, '0')
  return `${y}-${m}-${day}`
}

function addDaysISO(base: string, days: number): string {
  const d = new Date(`${base}T00:00:00`)
  d.setDate(d.getDate() + days)
  return iso(d)
}

function keyFor(dateStr: string, g: Granularity): string {
  if (g === 'day') return dateStr
  const d = new Date(`${dateStr}T00:00:00`)
  if (g === 'month') {
    return `${d.getFullYear()}-${String(d.getMonth()).padStart(2, '0')}`
  }
  return String(d.getFullYear())
}

const barChartConfig = {
  Pemasukan: {
    label: 'Pemasukan',
    color: 'hsl(var(--chart-1))',
  },
  Pengeluaran: {
    label: 'Pengeluaran',
    color: 'hsl(var(--chart-2))',
  },
} satisfies ChartConfig

// Gaya grafik: kurva halus, area pucat, titik bulat hanya di data terakhir.
function endDot(lastIndex: number, color: string) {
  return (p: { index?: number; cx?: number; cy?: number }) =>
    p.index === lastIndex && p.cx != null && p.cy != null ? (
      <circle
        key="end"
        cx={p.cx}
        cy={p.cy}
        r={5}
        fill={color}
        stroke="hsl(var(--card))"
        strokeWidth={2}
      />
    ) : (
      <g key={p.index} />
    )
}

export default function Dashboard() {
  const {
    activeTransactions: transactions,
    activeCategories: categories,
    overrides,
    isBusiness,
    noteSuggestions,
    loading,
    error,
    reloadAll,
    addTransaction,
    addTransactionWithId,
    voidTransaction,
  } = useFinanceData()

  const now = useMemo(() => new Date(), [])
  const [mode, setMode] = useState<RangeMode>('year')
  const [selYear, setSelYear] = useState(now.getFullYear())
  const [selMonth, setSelMonth] = useState(now.getMonth())
  const [customStart, setCustomStart] = useState(() =>
    addDaysISO(iso(now), -90),
  )
  const [customEnd, setCustomEnd] = useState(() => iso(now))
  const [barView, setBarView] = useState<ViewMode>('chart')
  const [pieKind, setPieKind] = useState<PieKind>('expense')
  const [trendCatId, setTrendCatId] = useState<string>('')
  const [detailKind, setDetailKind] = useState<PieKind>('expense')
  const [detailCatId, setDetailCatId] = useState<string>(ALL_CATEGORIES)

  // State Catat Cepat
  const [quickType, setQuickType] = useState<TxType>('expense')
  const [quickDateChoice, setQuickDateChoice] = useState<'today' | 'yesterday'>(
    'today',
  )
  const [quickCatId, setQuickCatId] = useState<string>('')
  const [quickAmtRaw, setQuickAmtRaw] = useState('')
  const [quickNote, setQuickNote] = useState('')
  const [quickErr, setQuickErr] = useState<string | null>(null)
  const [quickSaving, setQuickSaving] = useState(false)

  // Modal Tambah transaksi untuk keadaan kosong
  const [addOpen, setAddOpen] = useState(false)

  const years = useMemo(() => {
    const set = new Set<number>([now.getFullYear()])
    transactions.forEach((t) => set.add(Number(t.date.slice(0, 4))))
    return [...set].sort((a, b) => b - a)
  }, [transactions, now])

  const { startDate, endDate } = useMemo(() => {
    if (mode === 'month') {
      return {
        startDate: new Date(selYear, selMonth, 1),
        endDate: new Date(selYear, selMonth + 1, 0),
      }
    }
    if (mode === 'year') {
      return {
        startDate: new Date(selYear, 0, 1),
        endDate: new Date(selYear, 11, 31),
      }
    }
    if (mode === 'all') {
      const ys = years.length ? years : [now.getFullYear()]
      return {
        startDate: new Date(Math.min(...ys), 0, 1),
        endDate: new Date(Math.max(...ys), 11, 31),
      }
    }
    let a = new Date(`${customStart}T00:00:00`)
    let b = new Date(`${customEnd}T00:00:00`)
    if (a > b) [a, b] = [b, a]
    return { startDate: a, endDate: b }
  }, [mode, selYear, selMonth, customStart, customEnd, years, now])

  const startISO = iso(startDate)
  const endISO = iso(endDate)

  const granularity: Granularity = useMemo(() => {
    if (mode === 'month') return 'day'
    if (mode === 'year') return 'month'
    if (mode === 'all') return 'year'
    const spanDays = (endDate.getTime() - startDate.getTime()) / 86400000
    if (spanDays <= 62) return 'day'
    if (spanDays <= 731) return 'month'
    return 'year'
  }, [mode, startDate, endDate])

  const buckets = useMemo(() => {
    const out: Array<{ key: string; label: string }> = []
    const cur = new Date(startDate)
    const multiYear = startDate.getFullYear() !== endDate.getFullYear()
    if (granularity === 'day') {
      while (cur <= endDate) {
        out.push({ key: iso(cur), label: String(cur.getDate()) })
        cur.setDate(cur.getDate() + 1)
      }
    } else if (granularity === 'month') {
      cur.setDate(1)
      while (cur <= endDate) {
        const label = multiYear
          ? `${MONTHS_SHORT_ID[cur.getMonth()]} '${String(cur.getFullYear()).slice(2)}`
          : MONTHS_SHORT_ID[cur.getMonth()]
        out.push({
          key: `${cur.getFullYear()}-${String(cur.getMonth()).padStart(2, '0')}`,
          label,
        })
        cur.setMonth(cur.getMonth() + 1)
      }
    } else {
      cur.setMonth(0, 1)
      while (cur <= endDate) {
        out.push({
          key: String(cur.getFullYear()),
          label: String(cur.getFullYear()),
        })
        cur.setFullYear(cur.getFullYear() + 1)
      }
    }
    return out
  }, [startDate, endDate, granularity])

  const filtered: Transaction[] = useMemo(
    () => transactions.filter((t) => t.date >= startISO && t.date <= endISO),
    [transactions, startISO, endISO],
  )

  const {
    income: totalIncome,
    expense: totalExpense,
    closing: netBalance,
    effectiveOpening: opening,
    incomeWithCarry,
  } = useMemo(
    () => summarizeRangeBalance(transactions, overrides, startISO, endISO),
    [transactions, overrides, startISO, endISO],
  )

  const trendCategory = useMemo(() => {
    if (categories.length === 0) return null
    const found = categories.find((c) => c.id === trendCatId)
    if (found) return found
    return categories.find((c) => c.type === 'expense') ?? categories[0]
  }, [categories, trendCatId])

  const { barData, barAxis, trendData, trendAxis, trendTotal } = useMemo(() => {
    const incMap = new Map<string, number>()
    const expMap = new Map<string, number>()
    const catMap = new Map<string, number>()
    let tTotal = 0
    filtered.forEach((t) => {
      const k = keyFor(t.date, granularity)
      const amt = Number(t.amount)
      if (t.type === 'income') incMap.set(k, (incMap.get(k) ?? 0) + amt)
      else expMap.set(k, (expMap.get(k) ?? 0) + amt)
      if (trendCategory && t.category_id === trendCategory.id) {
        catMap.set(k, (catMap.get(k) ?? 0) + amt)
        tTotal += amt
      }
    })

    const bars = buckets.map((b) => ({
      label: b.label,
      Pemasukan: incMap.get(b.key) ?? 0,
      Pengeluaran: expMap.get(b.key) ?? 0,
    }))
    const maxBar = Math.max(
      0,
      ...bars.map((b) => Math.max(b.Pemasukan, b.Pengeluaran)),
    )
    const trends = buckets.map((b) => ({
      label: b.label,
      value: catMap.get(b.key) ?? 0,
    }))
    const maxTrend = Math.max(0, ...trends.map((d) => d.value))

    return {
      barData: bars,
      barAxis: niceAxisStep(maxBar, 4),
      trendData: trends,
      trendAxis: niceAxisStep(maxTrend, 4),
      trendTotal: tTotal,
    }
  }, [filtered, buckets, granularity, trendCategory])

  const rankData = useMemo(() => {
    const map = new Map<string, number>()
    filtered
      .filter((t) => t.type === pieKind)
      .forEach((t) => {
        const key = t.category_id ?? 'none'
        map.set(key, (map.get(key) ?? 0) + Number(t.amount))
      })
    return [...map.entries()]
      .map(([catId, value]) => {
        const cat = categories.find((c) => c.id === catId)
        return {
          name: cat?.name ?? 'Tanpa kategori',
          value,
          color: cat?.color ?? '#7D7A75',
          catId,
        }
      })
      .sort((a, b) => b.value - a.value)
  }, [filtered, categories, pieKind])

  const rankTotal = rankData.reduce((s, d) => s + d.value, 0)
  const rankMax = rankData[0]?.value || 1

  const detailByCat = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>()
    filtered
      .filter((t) => t.type === detailKind)
      .forEach((t) => {
        const k = t.category_id ?? 'none'
        const cur = map.get(k) ?? { count: 0, total: 0 }
        cur.count += 1
        cur.total += Number(t.amount)
        map.set(k, cur)
      })
    return [...map.entries()]
      .map(([catId, v]) => {
        const cat = categories.find((c) => c.id === catId)
        return {
          catId,
          name: cat?.name ?? 'Tanpa kategori',
          color: cat?.color ?? '#7D7A75',
          count: v.count,
          total: v.total,
        }
      })
      .sort((a, b) => b.total - a.total)
  }, [filtered, detailKind, categories])

  const detailTotalAll = detailByCat.reduce((s, d) => s + d.total, 0)

  const detailTx = useMemo(() => {
    if (detailCatId === ALL_CATEGORIES) return []
    return filtered
      .filter(
        (t) => t.type === detailKind && (t.category_id ?? 'none') === detailCatId,
      )
      .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
  }, [filtered, detailKind, detailCatId])

  const detailSelected = useMemo(() => {
    if (detailCatId === ALL_CATEGORIES) return null
    return detailByCat.find((d) => d.catId === detailCatId) ?? null
  }, [detailByCat, detailCatId])

  const rangeLabel = useMemo(() => {
    if (mode === 'month') return `${MONTHS_ID[selMonth]} ${selYear}`
    if (mode === 'year') return `Tahun ${selYear}`
    if (mode === 'all') return 'Semua waktu'
    return `${formatDateShortID(iso(startDate))} – ${formatDateShortID(iso(endDate))}`
  }, [mode, selMonth, selYear, startDate, endDate])

  const quickCats = useMemo(
    () => categories.filter((c) => c.type === quickType).slice(0, 5),
    [categories, quickType],
  )
  const resolvedQuickCatId = quickCats.some((c) => c.id === quickCatId)
    ? quickCatId
    : quickCats[0]?.id ?? ''

  async function handleQuickSubmit(e: FormEvent) {
    e.preventDefault()
    setQuickErr(null)
    const parsed = parseNominalInput(quickAmtRaw, false)
    if (!parsed.valid) {
      setQuickErr(parsed.error ?? 'Nominal tidak valid.')
      return
    }
    const today = todayISO()
    const dateVal =
      quickDateChoice === 'today' ? today : shiftDateISO(today, -1)
    setQuickSaving(true)
    const { id: createdId, error: err } = await addTransactionWithId({
      type: quickType,
      amount: parsed.value,
      category_id: resolvedQuickCatId || null,
      note: quickNote.trim() || undefined,
      date: dateVal,
    })
    setQuickSaving(false)
    if (err) {
      setQuickErr(err)
      return
    }
    setQuickAmtRaw('')
    setQuickNote('')
    let undone = false
    toast.success(`Tersimpan ${formatIDR(parsed.value)}.`, {
      duration: 5000,
      action: createdId
        ? {
            label: 'Urungkan',
            onClick: () => {
              if (undone) return
              undone = true
              void (async () => {
                const delErr = await voidTransaction(
                  createdId,
                  'Diurungkan dari catat cepat',
                )
                if (delErr) toast.error(delErr)
                else toast('Transaksi dibatalkan.')
              })()
            },
          }
        : undefined,
    })
  }

  const trendChartConfig = useMemo<ChartConfig>(
    () => ({
      value: {
        label: trendCategory?.name ?? 'Kategori',
        color:
          trendCategory?.type === 'income'
            ? 'hsl(var(--chart-1))'
            : 'hsl(var(--chart-2))',
      },
    }),
    [trendCategory],
  )

  if (loading) return <DashboardSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reloadAll()} />

  if (transactions.length === 0) {
    return (
      <div className="space-y-4">
        <div className="hidden items-center justify-between md:flex">
          <h1 className="text-[22px] font-bold">Dashboard</h1>
        </div>
        <Card className="flex flex-col items-center justify-center gap-3 p-10 text-center">
          <p className="text-base font-semibold">Belum ada transaksi</p>
          <p className="max-w-sm text-sm text-muted-foreground">
            Catat transaksi pertama Anda untuk melihat ringkasan saldo dan
            grafik bulanan.
          </p>
          <Button onClick={() => setAddOpen(true)}>
            <Plus className="h-4 w-4" />
            Tambah transaksi
          </Button>
        </Card>
        <Dialog open={addOpen} onOpenChange={setAddOpen}>
          <DialogContent className="max-w-md">
            <DialogHeader>
              <DialogTitle>Tambah Transaksi</DialogTitle>
              <DialogDescription>
                Catat pemasukan atau pengeluaran pertama Anda.
              </DialogDescription>
            </DialogHeader>
            <TransactionForm
              categories={categories}
              isBusiness={isBusiness}
              noteSuggestions={noteSuggestions}
              onSubmit={addTransaction}
              onDone={() => {
                setAddOpen(false)
                toast.success('Transaksi ditambahkan.')
              }}
            />
          </DialogContent>
        </Dialog>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {/* Header + selector rentang waktu */}
      <FadeIn className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="hidden text-[22px] font-bold md:block">
          Dashboard
        </h1>
        <Tabs
          value={mode}
          onValueChange={(v) => setMode(v as RangeMode)}
          className="w-full md:w-auto"
        >
          <TabsList className="grid w-full grid-cols-4 md:inline-flex md:w-auto">
            <TabsTrigger value="month">Bulan</TabsTrigger>
            <TabsTrigger value="year">Tahun</TabsTrigger>
            <TabsTrigger value="all">Semua</TabsTrigger>
            <TabsTrigger value="custom">Kustom</TabsTrigger>
          </TabsList>
        </Tabs>
      </FadeIn>

      {/* Kontrol detail periode bila perlu */}
      {mode !== 'all' && (
        <div className="flex flex-wrap items-center gap-2">
          {mode === 'month' && (
            <>
              <Select
                value={String(selMonth)}
                onValueChange={(v) => setSelMonth(Number(v))}
              >
                <SelectTrigger className="w-[140px] bg-card">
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
                value={String(selYear)}
                onValueChange={(v) => setSelYear(Number(v))}
              >
                <SelectTrigger className="w-[100px] bg-card">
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
            </>
          )}
          {mode === 'year' && (
            <Select
              value={String(selYear)}
              onValueChange={(v) => setSelYear(Number(v))}
            >
              <SelectTrigger className="w-[110px] bg-card">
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
          )}
          {mode === 'custom' && (
            <div className="flex flex-wrap items-center gap-2">
              <Label className="text-xs text-muted-foreground" htmlFor="d-start">
                Dari
              </Label>
              <Input
                id="d-start"
                type="date"
                className="w-auto bg-card"
                value={customStart}
                max={customEnd}
                onChange={(e) => setCustomStart(e.target.value)}
              />
              <Label className="text-xs text-muted-foreground" htmlFor="d-end">
                s.d.
              </Label>
              <Input
                id="d-end"
                type="date"
                className="w-auto bg-card"
                value={customEnd}
                min={customStart}
                onChange={(e) => setCustomEnd(e.target.value)}
              />
            </div>
          )}
          <span className="ml-auto text-xs text-muted-foreground">
            {rangeLabel}
          </span>
        </div>
      )}

      {/* KPI */}
      <SummaryCards
        income={incomeWithCarry}
        expense={totalExpense}
        balanceLabel="Selisih"
        mobileHeaderLabel={rangeLabel}
        incomeNote={
          opening !== 0
            ? `Termasuk saldo awal ${formatIDR(opening)} + pemasukan ${formatIDR(totalIncome)}`
            : undefined
        }
        balanceNote={
          opening !== 0
            ? `Pemasukan − Pengeluaran = ${formatIDR(netBalance)}`
            : `${filtered.length} transaksi di ${rangeLabel}`
        }
      />

      {/* Catat cepat */}
      <FadeIn>
        <Card className="p-4">
          <form onSubmit={handleQuickSubmit} noValidate className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Tabs
                value={quickType}
                onValueChange={(v) => setQuickType(v as TxType)}
              >
                <TabsList>
                  <TabsTrigger value="expense">− Keluar</TabsTrigger>
                  <TabsTrigger value="income">+ Masuk</TabsTrigger>
                </TabsList>
              </Tabs>

              <Tabs
                value={quickDateChoice}
                onValueChange={(v) =>
                  setQuickDateChoice(v as 'today' | 'yesterday')
                }
              >
                <TabsList>
                  <TabsTrigger value="today">Hari ini</TabsTrigger>
                  <TabsTrigger value="yesterday">Kemarin</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>

            {quickCats.length > 0 && (
              <div className="flex flex-wrap gap-1.5">
                {quickCats.map((c) => {
                  const active = resolvedQuickCatId === c.id
                  return (
                    <Button
                      key={c.id}
                      type="button"
                      size="sm"
                      variant={active ? 'secondary' : 'outline'}
                      onClick={() => setQuickCatId(c.id)}
                      className="px-3"
                    >
                      <span
                        className="h-2 w-2 shrink-0 rounded-full"
                        style={{ backgroundColor: c.color }}
                      />
                      {c.name}
                    </Button>
                  )
                })}
              </div>
            )}

            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[180px_1fr_auto]">
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
                  Rp
                </span>
                <Input
                  id="quick-amt"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  placeholder="Nominal"
                  value={quickAmtRaw}
                  aria-invalid={Boolean(quickErr)}
                  onChange={(e) => {
                    setQuickAmtRaw(formatNominalDraft(e.target.value))
                    if (quickErr) setQuickErr(null)
                  }}
                  className="pl-9 font-medium tabular-nums"
                />
              </div>
              <Input
                id="quick-note"
                placeholder="Catatan singkat..."
                value={quickNote}
                onChange={(e) => setQuickNote(e.target.value)}
              />
              <Button type="submit" disabled={quickSaving}>
                {quickSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                Simpan
              </Button>
            </div>

            {quickErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {quickErr}
              </p>
            )}
          </form>
        </Card>
      </FadeIn>

      {/* Grafik bar & peringkat kategori */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
        <FadeIn className="lg:col-span-3">
          <Card className="flex h-full flex-col">
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 pb-3">
              <CardTitle className="text-base font-semibold">
                Pemasukan vs Pengeluaran
              </CardTitle>
              <Tabs
                value={barView}
                onValueChange={(v) => setBarView(v as ViewMode)}
              >
                <TabsList>
                  <TabsTrigger value="chart">Grafik</TabsTrigger>
                  <TabsTrigger value="table">Tabel</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardHeader>
            <CardContent className="flex-1">
              <FadeTab key={barView}>
                {barView === 'chart' ? (
                  <ChartContainer
                    config={barChartConfig}
                    className="aspect-auto h-[260px] w-full"
                  >
                    <AreaChart
                      data={barData}
                      margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                    >
                      <XAxis
                        dataKey="label"
                        tickLine={false}
                        axisLine={false}
                      />
                      <YAxis
                        tickLine={false}
                        axisLine={false}
                        width={54}
                        domain={[0, barAxis.top]}
                        ticks={barAxis.ticks}
                        tickFormatter={(v) => formatCompactIDR(Number(v))}
                      />
                      <ChartTooltip
                        content={
                          <ChartTooltipContent
                            formatter={(val, name) => (
                              <div className="flex w-full items-center justify-between gap-4">
                                <span className="text-muted-foreground">
                                  {String(name)}
                                </span>
                                <span className="font-semibold tabular-nums text-foreground">
                                  {formatIDR(Number(val))}
                                </span>
                              </div>
                            )}
                          />
                        }
                      />
                      <ChartLegend content={<ChartLegendContent />} />
                      {(['Pemasukan', 'Pengeluaran'] as const).map((key) => (
                        <Area
                          key={key}
                          type="monotone"
                          dataKey={key}
                          stroke={`var(--color-${key})`}
                          strokeWidth={2.5}
                          fill={`var(--color-${key})`}
                          fillOpacity={0.12}
                          dot={endDot(barData.length - 1, `var(--color-${key})`)}
                          activeDot={{ r: 4 }}
                        />
                      ))}
                    </AreaChart>
                  </ChartContainer>
                ) : (
                  <>
                    <div className="hidden overflow-hidden rounded-lg border border-border sm:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Periode</TableHead>
                            <TableHead className="text-right">Masuk</TableHead>
                            <TableHead className="text-right">Keluar</TableHead>
                            <TableHead className="text-right">
                              Selisih
                            </TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {barData.map((d) => {
                            const diff = d.Pemasukan - d.Pengeluaran
                            return (
                              <TableRow key={d.label}>
                                <TableCell className="font-medium">
                                  {d.label}
                                </TableCell>
                                <TableCell className="text-right tabular-nums text-income-foreground">
                                  {fmtIn(d.Pemasukan)}
                                </TableCell>
                                <TableCell className="text-right tabular-nums text-expense-foreground">
                                  {fmtOut(d.Pengeluaran)}
                                </TableCell>
                                <TableCell
                                  className={`text-right font-semibold tabular-nums ${
                                    diff >= 0
                                      ? 'text-income-foreground'
                                      : 'text-expense-foreground'
                                  }`}
                                >
                                  {fmtNet(diff)}
                                </TableCell>
                              </TableRow>
                            )
                          })}
                        </TableBody>
                      </Table>
                    </div>
                    <div className="space-y-2 sm:hidden">
                      {barData.map((d) => {
                        const diff = d.Pemasukan - d.Pengeluaran
                        return (
                          <div
                            key={d.label}
                            className="rounded-lg border border-border p-3"
                          >
                            <div className="flex items-center justify-between">
                              <span className="text-sm font-semibold">
                                {d.label}
                              </span>
                              <span
                                className={`text-sm font-semibold tabular-nums ${
                                  diff >= 0
                                    ? 'text-income-foreground'
                                    : 'text-expense-foreground'
                                }`}
                              >
                                {fmtNet(diff)}
                              </span>
                            </div>
                            <div className="mt-1 flex justify-between text-xs tabular-nums">
                              <span className="text-income-foreground">
                                {fmtIn(d.Pemasukan)}
                              </span>
                              <span className="text-expense-foreground">
                                {fmtOut(d.Pengeluaran)}
                              </span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </FadeTab>
            </CardContent>
          </Card>
        </FadeIn>

        <FadeIn className="lg:col-span-2">
          <Card className="flex h-full flex-col">
            <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 pb-3">
              <CardTitle className="text-base font-semibold">
                Rincian Kategori
              </CardTitle>
              <Tabs
                value={pieKind}
                onValueChange={(v) => setPieKind(v as PieKind)}
              >
                <TabsList>
                  <TabsTrigger value="expense">Keluar</TabsTrigger>
                  <TabsTrigger value="income">Masuk</TabsTrigger>
                </TabsList>
              </Tabs>
            </CardHeader>
            <CardContent className="flex-1">
              {rankData.length === 0 ? (
                <p className="py-12 text-center text-sm text-muted-foreground">
                  Belum ada data di periode ini.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {rankData.slice(0, 8).map((r) => {
                    const pct =
                      rankTotal > 0 ? Math.round((r.value / rankTotal) * 100) : 0
                    const wPct = Math.round((r.value / rankMax) * 100)
                    const active = trendCategory?.id === r.catId
                    return (
                      <Button
                        key={r.catId}
                        type="button"
                        variant={active ? 'secondary' : 'ghost'}
                        onClick={() => {
                          if (r.catId !== 'none') setTrendCatId(r.catId)
                          setDetailKind(pieKind)
                          setDetailCatId(r.catId)
                        }}
                        className="h-auto w-full flex-col items-stretch gap-1.5 rounded-lg px-2.5 py-2 text-left font-normal"
                      >
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <span className="flex min-w-0 items-center gap-2 font-medium text-foreground">
                            <span
                              className="h-2 w-2 shrink-0 rounded-full"
                              style={{ backgroundColor: r.color }}
                            />
                            <span className="truncate">{r.name}</span>
                          </span>
                          <span
                            className={`shrink-0 font-semibold tabular-nums ${
                              pieKind === 'income'
                                ? 'text-income-foreground'
                                : 'text-expense-foreground'
                            }`}
                          >
                            {pieKind === 'income'
                              ? fmtIn(r.value)
                              : fmtOut(r.value)}{' '}
                            ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${wPct}%`,
                              backgroundColor:
                                pieKind === 'income'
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
            </CardContent>
          </Card>
        </FadeIn>
      </div>

      {/* Tren kategori */}
      {trendCategory && (
        <FadeIn>
          <Card>
            <CardHeader className="flex-col gap-2 space-y-0 pb-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <TrendingUp className="h-4 w-4 text-primary" />
                  Tren Kategori
                </CardTitle>
                <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                  <Badge
                    variant="outline"
                    className={
                      trendCategory.type === 'income'
                        ? 'border-transparent bg-income-muted text-income-foreground'
                        : 'border-transparent bg-expense-muted text-expense-foreground'
                    }
                  >
                    {trendCategory.type === 'income'
                      ? 'Pemasukan'
                      : 'Pengeluaran'}
                  </Badge>
                  <span>
                    Total {trendCategory.name}:{' '}
                    <b className="tabular-nums text-foreground">
                      {formatIDR(trendTotal)}
                    </b>
                  </span>
                </div>
              </div>

              <Select
                value={trendCategory.id}
                onValueChange={(v) => setTrendCatId(v)}
              >
                <SelectTrigger className="w-full sm:w-[210px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    <SelectLabel>Pengeluaran</SelectLabel>
                    {categories
                      .filter((c) => c.type === 'expense')
                      .map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                  </SelectGroup>
                  <SelectGroup>
                    <SelectLabel>Pemasukan</SelectLabel>
                    {categories
                      .filter((c) => c.type === 'income')
                      .map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent>
              <ChartContainer
                config={trendChartConfig}
                className="aspect-auto h-[220px] w-full"
              >
                <AreaChart
                  data={trendData}
                  margin={{ top: 8, right: 12, left: 0, bottom: 0 }}
                >
                  <XAxis dataKey="label" tickLine={false} axisLine={false} />
                  <YAxis
                    tickLine={false}
                    axisLine={false}
                    width={54}
                    domain={[0, trendAxis.top]}
                    ticks={trendAxis.ticks}
                    tickFormatter={(v) => formatCompactIDR(Number(v))}
                  />
                  <ChartTooltip
                    content={
                      <ChartTooltipContent
                        formatter={(val, name) => (
                          <div className="flex w-full items-center justify-between gap-4">
                            <span className="text-muted-foreground">
                              {String(name)}
                            </span>
                            <span className="font-semibold tabular-nums text-foreground">
                              {formatIDR(Number(val))}
                            </span>
                          </div>
                        )}
                      />
                    }
                  />
                  <Area
                    type="monotone"
                    dataKey="value"
                    name={trendCategory.name}
                    stroke={trendCategory.color}
                    strokeWidth={2.5}
                    fill={trendCategory.color}
                    fillOpacity={0.12}
                    dot={endDot(trendData.length - 1, trendCategory.color)}
                    activeDot={{ r: 4 }}
                  />
                </AreaChart>
              </ChartContainer>
            </CardContent>
          </Card>
        </FadeIn>
      )}

      {/* Detail transaksi per kategori & periode (fitur lama yang dipertahankan) */}
      <FadeIn>
        <Card>
          <CardHeader className="flex-col gap-2 space-y-0 pb-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <CardTitle className="text-base font-semibold">
                Detail {detailKind === 'expense' ? 'Pengeluaran' : 'Pemasukan'}
              </CardTitle>
              <p className="text-xs text-muted-foreground">{rangeLabel}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <Tabs
                value={detailKind}
                onValueChange={(v) => {
                  setDetailKind(v as PieKind)
                  setDetailCatId(ALL_CATEGORIES)
                }}
              >
                <TabsList>
                  <TabsTrigger value="expense">Keluar</TabsTrigger>
                  <TabsTrigger value="income">Masuk</TabsTrigger>
                </TabsList>
              </Tabs>

              <Select value={detailCatId} onValueChange={setDetailCatId}>
                <SelectTrigger className="w-[180px]">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL_CATEGORIES}>Semua kategori</SelectItem>
                  {detailByCat.map((d) => (
                    <SelectItem key={d.catId} value={d.catId}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </CardHeader>
          <CardContent>
            {detailByCat.length === 0 ? (
              <p className="py-10 text-center text-sm text-muted-foreground">
                Belum ada data di periode ini.
              </p>
            ) : detailCatId === ALL_CATEGORIES ? (
              <>
                <div className="hidden overflow-hidden rounded-lg border border-border sm:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Kategori</TableHead>
                        <TableHead className="text-right">Transaksi</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                        <TableHead className="text-right">%</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {detailByCat.map((d) => (
                        <TableRow
                          key={d.catId}
                          onClick={() => setDetailCatId(d.catId)}
                          className="cursor-pointer"
                        >
                          <TableCell>
                            <span className="flex items-center gap-2 font-medium">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: d.color }}
                              />
                              {d.name}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {d.count}
                          </TableCell>
                          <TableCell
                            className={`text-right font-semibold tabular-nums ${
                              detailKind === 'income'
                                ? 'text-income-foreground'
                                : 'text-expense-foreground'
                            }`}
                          >
                            {formatIDR(d.total)}
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {detailTotalAll > 0
                              ? Math.round((d.total / detailTotalAll) * 100)
                              : 0}
                            %
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                    <TableFooter>
                      <TableRow>
                        <TableCell>Total</TableCell>
                        <TableCell />
                        <TableCell className="text-right tabular-nums">
                          {formatIDR(detailTotalAll)}
                        </TableCell>
                        <TableCell />
                      </TableRow>
                    </TableFooter>
                  </Table>
                </div>
                <div className="space-y-2 sm:hidden">
                  {detailByCat.map((d) => (
                    <Button
                      key={d.catId}
                      type="button"
                      variant="outline"
                      onClick={() => setDetailCatId(d.catId)}
                      className="h-auto w-full justify-between gap-2 rounded-lg px-3 py-2.5 font-normal"
                    >
                      <span className="flex min-w-0 items-center gap-2">
                        <span
                          className="h-2.5 w-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: d.color }}
                        />
                        <span className="truncate font-medium">{d.name}</span>
                      </span>
                      <span
                        className={`shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums ${
                          detailKind === 'income'
                            ? 'text-income-foreground'
                            : 'text-expense-foreground'
                        }`}
                      >
                        {formatIDR(d.total)}
                      </span>
                    </Button>
                  ))}
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <Button
                    type="button"
                    variant="link"
                    size="sm"
                    onClick={() => setDetailCatId(ALL_CATEGORIES)}
                    className="h-auto px-0 text-xs"
                  >
                    <ChevronLeft className="h-3.5 w-3.5" />
                    Semua kategori
                  </Button>
                  {detailSelected && (
                    <span className="text-xs text-muted-foreground">
                      {detailSelected.name} · {detailSelected.count} transaksi ·
                      Total{' '}
                      <b
                        className={
                          detailKind === 'income'
                            ? 'text-income-foreground'
                            : 'text-expense-foreground'
                        }
                      >
                        {formatIDR(detailSelected.total)}
                      </b>
                    </span>
                  )}
                </div>
                <div className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                  {detailTx.map((t) => (
                    <div
                      key={t.id}
                      className="flex items-start justify-between gap-3 px-4 py-2.5"
                    >
                      <div className="min-w-0 flex-1 overflow-hidden">
                        <p className="break-words text-sm font-medium leading-snug">
                          {t.note?.trim() || 'Tanpa catatan'}
                        </p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {formatDateShortID(t.date)}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 whitespace-nowrap text-sm font-semibold tabular-nums ${
                          detailKind === 'income'
                            ? 'text-income-foreground'
                            : 'text-expense-foreground'
                        }`}
                      >
                        {formatIDR(t.amount)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      </FadeIn>
    </div>
  )
}
