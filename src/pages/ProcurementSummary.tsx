import { useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { AlertTriangle, Loader2, SlidersHorizontal } from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { useProcurement, useReorderPlans } from '@/hooks/useProcurement'
import {
  fmtNet,
  fmtOut,
  formatIDR,
  formatNominalDraft,
  groupThousands,
  parseNominalInput,
  todayISO,
} from '@/utils/format'
import { calcProcurementMetrics } from '@/utils/procurement'
import { describeReorderPlan, getLowStockItems } from '@/utils/stock'
import { formatFxDiff } from '@/utils/currency'
import { ProcurementSummarySkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn, FadeItem, FadeStagger } from '@/components/FadeUp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

export default function ProcurementSummaryPage() {
  const navigate = useNavigate()
  const { activeWorkspace, isBusiness, receipts } = useFinanceData()
  const {
    vendors,
    items,
    pos,
    grns,
    vendorInvoices,
    vendorPayments,
    budgets,
    vendorPrices,
    stockMovements,
    budgetSchemaMissing,
    loading,
    error,
    reload,
    upsertBudget,
  } = useProcurement(activeWorkspace?.id, isBusiness)

  // Dialog Atur Pagu
  const [budgetOpen, setBudgetOpen] = useState(false)
  const [catName, setCatName] = useState('')
  const [budgetRaw, setBudgetRaw] = useState('')
  const [budgetErr, setBudgetErr] = useState<string | null>(null)
  const [savingBudget, setSavingBudget] = useState(false)

  const currentYear = Number(todayISO().slice(0, 4))

  const metrics = useMemo(
    () =>
      calcProcurementMetrics({
        vendors,
        items,
        pos,
        grns,
        vendorInvoices,
        vendorPayments,
        budgets,
        budgetYear: currentYear,
      }),
    [
      vendors,
      items,
      pos,
      grns,
      vendorInvoices,
      vendorPayments,
      budgets,
      currentYear,
    ],
  )

  const maxVendorSpend = useMemo(
    () =>
      Math.max(
        1,
        ...metrics.vendorSpend.map(
          (v) => v.paidAmount || v.committedAmount,
        ),
      ),
    [metrics.vendorSpend],
  )

  const categorySuggestions = useMemo(
    () => metrics.budgetRows.map((b) => b.category),
    [metrics.budgetRows],
  )

  const reorderPlans = useReorderPlans({
    items,
    receipts,
    stockMovements,
    pos,
    grns,
    vendorPrices,
  })
  const lowStockItems = useMemo(
    () => getLowStockItems(items, reorderPlans),
    [items, reorderPlans],
  )
  const hasMonitoredItems = useMemo(
    () => items.some((it) => !it.archived_at && Number(it.min_stock ?? 0) > 0),
    [items],
  )

  function openBudgetModal(prefillCategory?: string) {
    const targetCat = prefillCategory ?? metrics.budgetRows[0]?.category ?? ''
    const existing = metrics.budgetRows.find((b) => b.category === targetCat)
    setCatName(targetCat)
    setBudgetRaw(
      existing && existing.budget > 0
        ? groupThousands(String(Math.round(existing.budget)))
        : '',
    )
    setBudgetErr(null)
    setBudgetOpen(true)
  }

  function handleCategoryInputChange(val: string) {
    setCatName(val)
    if (budgetErr) setBudgetErr(null)
    const matched = metrics.budgetRows.find(
      (b) => b.category.toLowerCase() === val.trim().toLowerCase(),
    )
    if (matched) {
      setBudgetRaw(
        matched.budget > 0
          ? groupThousands(String(Math.round(matched.budget)))
          : '',
      )
    }
  }

  async function handleSaveBudget(e: FormEvent) {
    e.preventDefault()
    if (savingBudget) return
    setBudgetErr(null)

    const cleanCat = catName.trim()
    if (!cleanCat) {
      setBudgetErr('Nama kategori anggaran wajib diisi.')
      return
    }
    const parsed = budgetRaw.trim()
      ? parseNominalInput(budgetRaw, true)
      : { valid: true, value: 0, error: null }
    if (!parsed.valid) {
      setBudgetErr(parsed.error ?? 'Nominal pagu tidak valid.')
      return
    }

    setSavingBudget(true)
    const err = await upsertBudget({
      category_name: cleanCat,
      budget_amount: parsed.value,
    })
    setSavingBudget(false)
    if (err) {
      setBudgetErr(err)
      return
    }

    setBudgetOpen(false)
    toast.success(`Pagu ${cleanCat} disimpan.`)
  }

  if (loading) return <ProcurementSummarySkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-[22px] font-bold md:block">
          Ringkasan
        </h1>
        <Button type="button" onClick={() => openBudgetModal()}>
          <SlidersHorizontal className="h-4 w-4" />
          Atur pagu
        </Button>
      </FadeIn>

      {budgetSchemaMissing && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-muted px-3.5 py-2.5 text-xs text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Penyimpanan pagu pengadaan memerlukan Migrasi 06 (
            <code>20261215_06_procurement_budgets.sql</code>) di SQL Editor
            Supabase.
          </span>
        </div>
      )}

      {/* 4 Kartu KPI Pengadaan */}
      <FadeStagger className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <FadeItem>
          <Card className="h-full p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Sudah dibayar
            </p>
            <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums text-expense-foreground">
              {fmtOut(metrics.totalPaid)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Total pembayaran tagihan vendor
            </p>
            {metrics.totalFxDiff !== 0 && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {formatFxDiff(metrics.totalFxDiff)} sudah termasuk
              </p>
            )}
          </Card>
        </FadeItem>

        <FadeItem>
          <Card className="h-full p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Hemat vs acuan
            </p>
            <p
              className={`mt-1.5 text-2xl font-bold tracking-tight tabular-nums ${
                metrics.totalSavings >= 0
                  ? 'text-income-foreground'
                  : 'text-expense-foreground'
              }`}
            >
              {fmtNet(metrics.totalSavings)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Termasuk ongkir PO
            </p>
          </Card>
        </FadeItem>

        <FadeItem>
          <Card className="h-full p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Ketepatan kirim
            </p>
            <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums">
              {metrics.onTimePct !== null ? `${metrics.onTimePct}%` : '—'}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              {metrics.totalGrns > 0
                ? `${metrics.onTimeGrns} dari ${metrics.totalGrns} tepat waktu`
                : 'Belum ada penerimaan'}
            </p>
          </Card>
        </FadeItem>

        <FadeItem>
          <Card className="h-full p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Komitmen PO terbuka
            </p>
            <p className="mt-1.5 text-2xl font-bold tracking-tight tabular-nums">
              {formatIDR(metrics.openCommitment)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Pagu: {formatIDR(metrics.totalBudget)}
            </p>
          </Card>
        </FadeItem>
      </FadeStagger>

      {/* 2 Kartu Peringkat: Belanja per Vendor & Anggaran Kategori */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <FadeIn>
          <Card className="h-full overflow-hidden">
            <CardHeader className="border-b border-border py-3.5">
              <CardTitle className="text-base font-semibold">
                Belanja per vendor
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              {metrics.vendorSpend.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Belum ada vendor aktif.
                </p>
              ) : (
                <div className="space-y-3.5">
                  {metrics.vendorSpend.map((v) => {
                    const barValue = v.paidAmount || v.committedAmount
                    const widthPct =
                      barValue > 0
                        ? Math.max(4, Math.round((barValue / maxVendorSpend) * 100))
                        : 0
                    return (
                      <div key={v.vendorId} className="space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="min-w-0 truncate font-medium">
                            {v.name}
                          </span>
                          <span className="shrink-0 whitespace-nowrap font-semibold tabular-nums">
                            {formatIDR(v.paidAmount)}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span>
                            {v.onTime.pct === null
                              ? 'Belum ada data kirim'
                              : `${v.onTime.pct}% tepat waktu`}
                          </span>
                          {v.committedAmount > 0 && (
                            <span className="tabular-nums">
                              Komitmen terbuka: {formatIDR(v.committedAmount)}
                            </span>
                          )}
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className="h-full rounded-full bg-primary transition-all"
                            style={{ width: `${widthPct}%` }}
                          />
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}
            </CardContent>
          </Card>
        </FadeIn>

        <FadeIn>
          <Card className="h-full overflow-hidden">
            <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 border-b border-border py-3.5">
              <CardTitle className="text-base font-semibold">
                Anggaran kategori {metrics.budgetYear}
              </CardTitle>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openBudgetModal()}
              >
                Atur pagu
              </Button>
            </CardHeader>
            <CardContent className="pt-4">
              {metrics.budgetRows.length === 0 ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  Belum ada kategori barang atau pagu anggaran.
                </p>
              ) : (
                <div className="space-y-3">
                  {metrics.budgetRows.map((b) => {
                    const warnBar = b.overBudget || b.pctUsed > 85
                    return (
                      <Button
                        key={b.category}
                        type="button"
                        variant="ghost"
                        onClick={() => openBudgetModal(b.category)}
                        className="h-auto w-full flex-col items-stretch gap-1.5 rounded-lg border border-border/60 px-3 py-2.5 text-left font-normal whitespace-normal hover:bg-accent"
                      >
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="min-w-0 truncate font-medium text-foreground">
                            {b.category}
                          </span>
                          <span className="shrink-0 whitespace-nowrap text-xs font-semibold tabular-nums text-foreground">
                            {b.budget > 0
                              ? `${formatIDR(b.used)} / ${formatIDR(b.budget)}`
                              : `${formatIDR(b.used)} · Pagu belum diatur`}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span className="tabular-nums">
                            Dibayar: {formatIDR(b.paid)} · Terbuka:{' '}
                            {formatIDR(b.committed)}
                          </span>
                          {b.overBudget && (
                            <span className="font-semibold text-expense-foreground">
                              Melebihi pagu
                            </span>
                          )}
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                          <div
                            className={`h-full rounded-full transition-all ${
                              warnBar ? 'bg-expense' : 'bg-income'
                            }`}
                            style={{ width: `${b.pctUsed}%` }}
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

      {/* Daftar Perlu Pesan Ulang */}
      <FadeIn>
        <Card className="overflow-hidden">
          <CardHeader className="flex-row items-center justify-between gap-2 space-y-0 border-b border-border py-3.5">
            <CardTitle className="text-base font-semibold">
              Perlu pesan ulang
            </CardTitle>
            {lowStockItems.length > 0 && (
              <Badge className="border-transparent bg-warning-muted text-warning">
                {lowStockItems.length} barang
              </Badge>
            )}
          </CardHeader>
          <CardContent className="p-0">
            {lowStockItems.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                {hasMonitoredItems
                  ? 'Semua barang yang dipantau berada di atas titik pesan ulang.'
                  : 'Belum ada barang dengan stok minimum yang dipantau.'}
              </p>
            ) : (
              <div className="divide-y divide-border">
                {lowStockItems.map((it) => (
                  <div
                    key={it.id}
                    className="flex flex-col gap-2.5 p-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-foreground">
                          {it.name}
                        </span>
                        <Badge className="border-transparent bg-warning-muted text-warning">
                          Perlu pesan ulang
                        </Badge>
                      </div>
                      <p className="text-xs text-muted-foreground tabular-nums">
                        {it.category_name} · Stok:{' '}
                        <strong className="text-foreground">
                          {it.stock} {it.unit}
                        </strong>{' '}
                        · Pesan ulang di: {reorderPlans.get(it.id)?.point} {it.unit}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {describeReorderPlan(reorderPlans.get(it.id)!, it.unit)}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      className="shrink-0 self-start sm:self-center"
                      onClick={() =>
                        navigate(`/pengadaan?buat_pr=${encodeURIComponent(it.id)}`)
                      }
                    >
                      Buat permintaan
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </FadeIn>

      {/* Dialog Atur Pagu Anggaran */}
      <Dialog open={budgetOpen} onOpenChange={setBudgetOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Atur Pagu Anggaran</DialogTitle>
            <DialogDescription>
              Pagu berlaku per tahun ({metrics.budgetYear}). Tetapkan batas
              anggaran pengadaan per kategori barang. Isi 0 untuk menghapus
              batas pagu.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveBudget} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="bud-cat">Kategori barang</Label>
              <Input
                id="bud-cat"
                list="bud-cat-list"
                value={catName}
                onChange={(e) => handleCategoryInputChange(e.target.value)}
                placeholder="Nama kategori barang"
              />
              <datalist id="bud-cat-list">
                {categorySuggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="bud-amt">Pagu anggaran (Rp)</Label>
              <div className="relative">
                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
                  Rp
                </span>
                <Input
                  id="bud-amt"
                  type="text"
                  inputMode="decimal"
                  autoComplete="off"
                  value={budgetRaw}
                  onChange={(e) => {
                    setBudgetRaw(formatNominalDraft(e.target.value))
                    if (budgetErr) setBudgetErr(null)
                  }}
                  placeholder="0"
                  className="pl-9 font-medium tabular-nums"
                />
              </div>
            </div>
            {budgetErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {budgetErr}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setBudgetOpen(false)}
                disabled={savingBudget}
              >
                Batal
              </Button>
              <Button type="submit" disabled={savingBudget}>
                {savingBudget && <Loader2 className="h-4 w-4 animate-spin" />}
                Simpan pagu
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  )
}
