import { useMemo, useState, type FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  ClipboardCheck,
  History,
  Loader2,
  PackageMinus,
  Plus,
} from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { useProcurement, useReorderPlans } from '@/hooks/useProcurement'
import type { ProcItem, StockMovement, StockOutReason } from '@/types'
import {
  fmtNet,
  formatDateShortID,
  formatIDR,
  formatNominalDraft,
  groupThousands,
  monthEndISO,
  monthStartISO,
  parseNominalInput,
  todayISO,
} from '@/utils/format'
import { parseQtyInput } from '@/utils/receipt'
import {
  calcItemProfit,
  calcStockValue,
  describeReorderPlan,
  isItemLowStock,
} from '@/utils/stock'
import {
  STOCK_OUT_REASONS,
  canVoidStockMovement,
  parseNonNegativeQtyInput,
  validateStockOpnameInput,
  validateStockOutInput,
} from '@/utils/procurement'
import { ItemsSkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn } from '@/components/FadeUp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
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
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'

const ITEM_UNITS = ['sak', 'pack', 'botol', 'unit', 'kg', 'pcs', 'dus'] as const
const DEFAULT_CATEGORIES = [
  'Pupuk & Bibit',
  'Pestisida & Obat',
  'Alat Pertanian',
  'Operasional',
] as const

function ledgerTypeLabel(refType: string): string {
  switch (refType) {
    case 'opening':
      return 'Stok awal'
    case 'cost_opening':
      return 'Nilai awal'
    case 'receipt':
      return 'Nota'
    case 'receipt_void':
      return 'Batal nota'
    case 'grn':
      return 'Penerimaan'
    case 'grn_void':
      return 'Batal terima'
    case 'stock_out':
      return 'Barang keluar'
    case 'stock_out_void':
      return 'Batal keluar'
    case 'stock_opname':
      return 'Stok opname'
    case 'stock_opname_void':
      return 'Batal opname'
    default:
      return refType
  }
}

type ProfitPeriod = 'month' | 'year' | 'all'

function profitRange(period: ProfitPeriod): [string, string] {
  const year = Number(todayISO().slice(0, 4))
  const month = Number(todayISO().slice(5, 7)) - 1
  if (period === 'month') return [monthStartISO(year, month), monthEndISO(year, month)]
  if (period === 'year') return [`${year}-01-01`, `${year}-12-31`]
  return ['0000-01-01', '9999-12-31']
}

function EstimateBadge() {
  return (
    <Badge
      variant="outline"
      className="text-[11px] font-normal text-muted-foreground"
      title="Memakai harga acuan, bukan harga beli sebenarnya"
    >
      perkiraan
    </Badge>
  )
}

export default function ItemsPage() {
  const navigate = useNavigate()
  const {
    activeWorkspace,
    isBusiness,
    activeCategories,
    receipts,
    receiptStockNotice,
  } = useFinanceData()
  const {
    items,
    stockLedger,
    stockMovements,
    vendorPrices,
    pos,
    grns,
    stockSchemaMissing,
    loading,
    error,
    reload,
    createItem,
    updateItem,
    archiveItem,
    restoreItem,
    createStockOut,
    createStockOpname,
    voidStockMovement,
  } = useProcurement(activeWorkspace?.id, isBusiness)

  const [showArchived, setShowArchived] = useState(false)
  const [profitPeriod, setProfitPeriod] = useState<ProfitPeriod>('month')
  // Sebelum Migrasi 11 belum ada harga rata-rata, jadi nilai dan laba disembunyikan
  const hasCost = !receiptStockNotice

  const reorderPlans = useReorderPlans({
    items,
    receipts,
    stockMovements,
    pos,
    grns,
    vendorPrices,
  })
  const stockTotal = useMemo(
    () => ({
      value: items.reduce((sum, it) => sum + calcStockValue(it), 0),
      estimated: items.filter((it) => it.stock > 0 && it.avg_cost_is_estimate).length,
    }),
    [items],
  )
  const profitRows = useMemo(() => {
    const names = new Map(items.map((it) => [it.id, it]))
    return calcItemProfit(receipts, ...profitRange(profitPeriod)).map((r) => ({
      ...r,
      name: names.get(r.itemId)?.name ?? 'Barang',
      unit: names.get(r.itemId)?.unit ?? '',
    }))
  }, [receipts, items, profitPeriod])
  const profitTotal = profitRows.reduce((sum, r) => sum + r.profit, 0)

  // Modal Tambah / Ubah Barang
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ProcItem | null>(null)
  const [bName, setBName] = useState('')
  const [bCategory, setBCategory] = useState<string>('Pupuk & Bibit')
  const [bUnit, setBUnit] = useState<string>('sak')
  const [bPriceRaw, setBPriceRaw] = useState('')
  const [bStockRaw, setBStockRaw] = useState('0')
  const [bMinStockRaw, setBMinStockRaw] = useState('0')
  const [bErr, setBErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [archiveTarget, setArchiveTarget] = useState<ProcItem | null>(null)

  // Modal Barang Keluar
  const [outOpen, setOutOpen] = useState(false)
  const [outItemId, setOutItemId] = useState('')
  const [outQtyRaw, setOutQtyRaw] = useState('1')
  const [outDate, setOutDate] = useState(todayISO())
  const [outReason, setOutReason] = useState<StockOutReason>('usage')
  const [outNote, setOutNote] = useState('')
  const [outErr, setOutErr] = useState<string | null>(null)
  const [savingOut, setSavingOut] = useState(false)

  // Modal Stok Opname
  const [opnOpen, setOpnOpen] = useState(false)
  const [opnItemId, setOpnItemId] = useState('')
  const [opnPhysRaw, setOpnPhysRaw] = useState('')
  const [opnDate, setOpnDate] = useState(todayISO())
  const [opnNote, setOpnNote] = useState('')
  const [opnErr, setOpnErr] = useState<string | null>(null)
  const [savingOpn, setSavingOpn] = useState(false)

  // Modal Batalkan Mutasi Stok Manual
  const [voidTarget, setVoidTarget] = useState<StockMovement | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidErr, setVoidErr] = useState<string | null>(null)
  const [savingVoid, setSavingVoid] = useState(false)

  // Modal Mutasi Stok
  const [stockModalOpen, setStockModalOpen] = useState(false)
  const [stockItemId, setStockItemId] = useState<string | null>(null)

  const expenseCategories = useMemo(
    () => activeCategories.filter((c) => c.type === 'expense'),
    [activeCategories],
  )

  const categoryChoices = useMemo(() => {
    const names = new Set<string>()
    expenseCategories.forEach((c) => names.add(c.name))
    DEFAULT_CATEGORIES.forEach((c) => names.add(c))
    return [...names]
  }, [expenseCategories])

  const activeItems = useMemo(
    () => items.filter((it) => !it.archived_at),
    [items],
  )

  const visibleItems = useMemo(
    () => items.filter((it) => showArchived || !it.archived_at),
    [items, showArchived],
  )

  const stockFocusItem = useMemo(
    () => (stockItemId ? items.find((i) => i.id === stockItemId) ?? null : null),
    [items, stockItemId],
  )

  const outItem = useMemo(
    () => activeItems.find((i) => i.id === outItemId) ?? null,
    [activeItems, outItemId],
  )

  const outPreview = useMemo(() => {
    if (!outItem) return null
    const parsed = parseQtyInput(outQtyRaw)
    if (!parsed.valid) return { valid: false, error: parsed.error, stockAfter: outItem.stock }
    return validateStockOutInput(outItem, {
      date: outDate,
      qty: parsed.value,
      reason_code: outReason,
    })
  }, [outItem, outQtyRaw, outDate, outReason])

  const opnItem = useMemo(
    () => activeItems.find((i) => i.id === opnItemId) ?? null,
    [activeItems, opnItemId],
  )

  const opnPreview = useMemo(() => {
    if (!opnItem) return null
    const parsed = opnPhysRaw.trim()
      ? parseNonNegativeQtyInput(opnPhysRaw)
      : { valid: false, value: 0, error: null }
    if (!parsed.valid) return null
    return validateStockOpnameInput(opnItem, {
      date: opnDate,
      physical_stock: parsed.value,
    })
  }, [opnItem, opnPhysRaw, opnDate])

  const ledgerRows = useMemo(() => {
    const itemMap = new Map(items.map((i) => [i.id, i]))
    const movMap = new Map<string, StockMovement>()
    for (const m of stockMovements) {
      movMap.set(`${m.item_id}:${m.number}`, m)
    }
    return stockLedger
      .filter((entry) => !stockItemId || entry.item_id === stockItemId)
      .slice()
      .sort(
        (a, b) =>
          b.date.localeCompare(a.date) ||
          b.created_at.localeCompare(a.created_at),
      )
      .map((entry) => {
        const it = itemMap.get(entry.item_id)
        const movement =
          entry.ref_type === 'stock_out' || entry.ref_type === 'stock_opname'
            ? movMap.get(`${entry.item_id}:${entry.ref_code}`) ?? null
            : null
        return {
          ...entry,
          itemName: it?.name ?? 'Barang',
          itemUnit: it?.unit ?? '',
          movement,
        }
      })
  }, [stockLedger, stockMovements, items, stockItemId])

  function openNewItem() {
    setEditing(null)
    setBName('')
    setBCategory(categoryChoices[0] ?? 'Operasional')
    setBUnit('sak')
    setBPriceRaw('')
    setBStockRaw('0')
    setBMinStockRaw('0')
    setBErr(null)
    setFormOpen(true)
  }

  function openEditItem(it: ProcItem) {
    setEditing(it)
    setBName(it.name)
    setBCategory(it.category_name || categoryChoices[0] || 'Operasional')
    setBUnit(it.unit || 'unit')
    setBPriceRaw(groupThousands(String(Math.round(it.ref_price))))
    setBStockRaw(String(it.stock))
    setBMinStockRaw(String(it.min_stock ?? 0))
    setBErr(null)
    setFormOpen(true)
  }

  async function handleSaveItem(e: FormEvent) {
    e.preventDefault()
    setBErr(null)
    if (!bName.trim()) {
      setBErr('Nama barang wajib diisi.')
      return
    }
    const parsedPrice = parseNominalInput(bPriceRaw, false)
    if (!parsedPrice.valid) {
      setBErr(parsedPrice.error ?? 'Harga acuan wajib lebih dari 0.')
      return
    }

    let stockVal = 0
    if (!editing) {
      const trimmedStock = bStockRaw.trim()
      if (!trimmedStock || trimmedStock === '0') {
        stockVal = 0
      } else {
        const parsedStock = parseQtyInput(trimmedStock)
        if (!parsedStock.valid) {
          setBErr(
            parsedStock.error?.replace('Qty', 'Stok awal') ??
              'Stok awal tidak valid.',
          )
          return
        }
        stockVal = parsedStock.value
      }
    }

    const parsedMinStock = parseNonNegativeQtyInput(bMinStockRaw)
    if (!parsedMinStock.valid) {
      setBErr(
        parsedMinStock.error?.replace('Jumlah', 'Stok minimum') ??
          'Stok minimum tidak valid.',
      )
      return
    }

    const matchedExpCat = expenseCategories.find((c) => c.name === bCategory)
    setSaving(true)
    const err = editing
      ? await updateItem(editing.id, {
          name: bName.trim(),
          category_name: bCategory,
          expense_category_id: matchedExpCat?.id ?? editing.expense_category_id,
          unit: bUnit,
          ref_price: parsedPrice.value,
          min_stock: parsedMinStock.value,
        })
      : await createItem({
          name: bName.trim(),
          category_name: bCategory,
          expense_category_id: matchedExpCat?.id ?? null,
          unit: bUnit,
          ref_price: parsedPrice.value,
          stock: stockVal,
          min_stock: parsedMinStock.value,
        })
    setSaving(false)
    if (err) {
      setBErr(err)
      return
    }
    setFormOpen(false)
    toast.success(editing ? 'Barang diperbarui.' : 'Barang ditambahkan.')
  }

  async function handleConfirmArchive() {
    if (!archiveTarget) return
    const err = await archiveItem(archiveTarget.id)
    setArchiveTarget(null)
    if (err) {
      toast.error(err)
      return
    }
    setFormOpen(false)
    toast.success('Barang diarsipkan.')
  }

  async function handleRestore(it: ProcItem) {
    const err = await restoreItem(it.id)
    if (err) toast.error(err)
    else toast.success('Barang dipulihkan.')
  }

  function openStockHistory(itemId: string | null) {
    setStockItemId(itemId)
    setStockModalOpen(true)
  }

  function openStockOut(prefillItemId?: string) {
    const firstValid =
      (prefillItemId
        ? activeItems.find((i) => i.id === prefillItemId)
        : undefined) ??
      activeItems.find((i) => i.stock > 0) ??
      activeItems[0]
    setOutItemId(firstValid?.id ?? '')
    setOutQtyRaw('1')
    setOutDate(todayISO())
    setOutReason('usage')
    setOutNote('')
    setOutErr(null)
    setOutOpen(true)
  }

  function openStockOpname(prefillItemId?: string) {
    const firstValid =
      (prefillItemId
        ? activeItems.find((i) => i.id === prefillItemId)
        : undefined) ?? activeItems[0]
    setOpnItemId(firstValid?.id ?? '')
    setOpnPhysRaw(firstValid ? String(firstValid.stock) : '0')
    setOpnDate(todayISO())
    setOpnNote('')
    setOpnErr(null)
    setOpnOpen(true)
  }

  async function handleSaveStockOut(e: FormEvent) {
    e.preventDefault()
    setOutErr(null)
    const parsedQty = parseQtyInput(outQtyRaw)
    if (!parsedQty.valid) {
      setOutErr(
        parsedQty.error?.replace('Qty', 'Jumlah keluar') ??
          'Jumlah keluar tidak valid.',
      )
      return
    }
    const check = validateStockOutInput(outItem, {
      date: outDate,
      qty: parsedQty.value,
      reason_code: outReason,
    })
    if (!check.valid || !outItem) {
      setOutErr(check.error ?? 'Data barang keluar tidak valid.')
      return
    }
    setSavingOut(true)
    const err = await createStockOut({
      item_id: outItem.id,
      date: outDate.trim(),
      qty: parsedQty.value,
      reason_code: outReason,
      note: outNote.trim() || null,
    })
    setSavingOut(false)
    if (err) {
      setOutErr(err)
      return
    }
    setOutOpen(false)
    toast.success(`Barang keluar ${outItem.name} dicatat.`)
  }

  async function handleSaveStockOpname(e: FormEvent) {
    e.preventDefault()
    setOpnErr(null)
    if (!opnPhysRaw.trim()) {
      setOpnErr('Stok fisik wajib diisi.')
      return
    }
    const parsedPhys = parseNonNegativeQtyInput(opnPhysRaw)
    if (!parsedPhys.valid) {
      setOpnErr(
        parsedPhys.error?.replace('Jumlah', 'Stok fisik') ??
          'Stok fisik tidak valid.',
      )
      return
    }
    const check = validateStockOpnameInput(opnItem, {
      date: opnDate,
      physical_stock: parsedPhys.value,
    })
    if (!check.valid || !opnItem) {
      setOpnErr(check.error ?? 'Data stok opname tidak valid.')
      return
    }
    setSavingOpn(true)
    const err = await createStockOpname({
      item_id: opnItem.id,
      date: opnDate.trim(),
      physical_stock: parsedPhys.value,
      note: opnNote.trim() || null,
    })
    setSavingOpn(false)
    if (err) {
      setOpnErr(err)
      return
    }
    setOpnOpen(false)
    toast.success(`Stok opname ${opnItem.name} dicatat.`)
  }

  function openVoidMovement(mov: StockMovement) {
    setVoidTarget(mov)
    setVoidReason('')
    const item = items.find((it) => it.id === mov.item_id)
    if (item) {
      const check = canVoidStockMovement(mov, Number(item.stock), item.unit)
      setVoidErr(check.allowed ? null : check.error)
    } else {
      setVoidErr(null)
    }
  }

  async function handleConfirmVoidMovement(e: FormEvent) {
    e.preventDefault()
    if (!voidTarget) return
    const clean = voidReason.trim()
    if (!clean) {
      setVoidErr('Alasan pembatalan wajib diisi.')
      return
    }
    setSavingVoid(true)
    const err = await voidStockMovement(voidTarget.id, clean)
    setSavingVoid(false)
    if (err) {
      setVoidErr(err)
      return
    }
    setVoidTarget(null)
    toast.success(`Mutasi ${voidTarget.number} dibatalkan.`)
  }

  function goCreatePrForItem(itemId: string) {
    navigate(`/pengadaan?buat_pr=${encodeURIComponent(itemId)}`)
  }

  if (loading) return <ItemsSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-[22px] font-bold md:block">
          Barang
        </h1>
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-2 pr-1">
            <Checkbox
              id="chk-arch-items"
              checked={showArchived}
              onCheckedChange={(v) => setShowArchived(Boolean(v))}
            />
            <Label
              htmlFor="chk-arch-items"
              className="cursor-pointer text-xs font-normal text-muted-foreground"
            >
              Tampilkan arsip
            </Label>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={activeItems.length === 0 || stockSchemaMissing}
            onClick={() => openStockOut()}
          >
            <PackageMinus className="h-4 w-4" />
            Barang keluar
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={activeItems.length === 0 || stockSchemaMissing}
            onClick={() => openStockOpname()}
          >
            <ClipboardCheck className="h-4 w-4" />
            Stok opname
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => openStockHistory(null)}
          >
            <History className="h-4 w-4" />
            Riwayat stok
          </Button>
          <Button type="button" onClick={openNewItem}>
            <Plus className="h-4 w-4" />
            Tambah barang
          </Button>
        </div>
      </FadeIn>

      {stockSchemaMissing && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-muted px-3.5 py-2.5 text-xs text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Fitur barang keluar, stok opname, dan stok minimum memerlukan
            Migrasi 07 (<code>20261216_07_stock_movements.sql</code>) di SQL
            Editor Supabase.
          </span>
        </div>
      )}

      {!hasCost && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-muted px-3.5 py-2.5 text-xs text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Nilai stok dan laba kotor belum bisa ditampilkan. Jalankan Migrasi
            11 (<code>20261218_11_stock_value.sql</code>) di SQL Editor
            Supabase, lalu muat ulang halaman.
          </span>
        </div>
      )}

      {hasCost && (
        <FadeIn>
          <Card className="p-4">
            <p className="text-xs text-muted-foreground">Total nilai gudang</p>
            <p className="mt-0.5 text-[22px] font-bold leading-tight tabular-nums">
              {formatIDR(stockTotal.value)}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Stok x harga rata-rata beli, termasuk ongkir.
              {stockTotal.estimated > 0 &&
                ` ${stockTotal.estimated} barang masih memakai perkiraan dari harga acuan.`}
            </p>
          </Card>
        </FadeIn>
      )}

      <FadeIn>
        <Card className="overflow-hidden">
          <CardHeader className="border-b border-border py-3.5">
            <CardTitle className="text-base font-semibold">
              Katalog barang ({visibleItems.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {visibleItems.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                <p className="text-sm font-semibold">Belum ada barang</p>
                <p className="text-xs text-muted-foreground">
                  Tambahkan barang beserta harga acuan dan stok awal untuk mulai
                  membuat permintaan pembelian.
                </p>
              </div>
            ) : (
              <>
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Barang</TableHead>
                        <TableHead>Kategori</TableHead>
                        <TableHead className="text-right">Harga acuan</TableHead>
                        <TableHead className="text-right">Stok</TableHead>
                        {hasCost && (
                          <TableHead className="text-right">Nilai stok</TableHead>
                        )}
                        <TableHead className="text-right">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleItems.map((it) => {
                        const archived = Boolean(it.archived_at)
                        const plan = reorderPlans.get(it.id)
                        const lowStock = isItemLowStock(it, plan)
                        return (
                          <TableRow
                            key={it.id}
                            className={archived ? 'opacity-60' : ''}
                          >
                            <TableCell className="font-semibold">
                              <div className="flex flex-wrap items-center gap-2">
                                <span>{it.name}</span>
                                {lowStock && (
                                  <Badge className="border-transparent bg-warning-muted text-warning">
                                    Perlu pesan ulang
                                  </Badge>
                                )}
                              </div>
                              {plan && plan.source !== 'off' && !archived && (
                                <p className="mt-0.5 max-w-sm text-[11px] font-normal text-muted-foreground">
                                  {describeReorderPlan(plan, it.unit)}
                                </p>
                              )}
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {it.category_name}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatIDR(it.ref_price)}/{it.unit}
                            </TableCell>
                            <TableCell className="text-right font-semibold tabular-nums">
                              <div>
                                {it.stock} {it.unit}
                              </div>
                              {plan && plan.point > 0 && (
                                <div className="whitespace-nowrap text-[11px] font-normal text-muted-foreground">
                                  Pesan ulang di: {plan.point} {it.unit}
                                </div>
                              )}
                            </TableCell>
                            {hasCost && (
                              <TableCell className="text-right tabular-nums">
                                <div className="font-semibold">
                                  {formatIDR(calcStockValue(it))}
                                </div>
                                {it.avg_cost != null && (
                                  <div className="whitespace-nowrap text-[11px] text-muted-foreground">
                                    {formatIDR(it.avg_cost)}/{it.unit}
                                  </div>
                                )}
                                {it.avg_cost_is_estimate && <EstimateBadge />}
                              </TableCell>
                            )}
                            <TableCell className="text-right">
                              <div className="flex flex-wrap justify-end gap-1.5">
                                {lowStock && (
                                  <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => goCreatePrForItem(it.id)}
                                  >
                                    Buat permintaan
                                  </Button>
                                )}
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openStockHistory(it.id)}
                                >
                                  Mutasi
                                </Button>
                                {archived ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void handleRestore(it)}
                                  >
                                    Pulihkan
                                  </Button>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => openEditItem(it)}
                                  >
                                    Ubah
                                  </Button>
                                )}
                              </div>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>

                <div className="divide-y divide-border md:hidden">
                  {visibleItems.map((it) => {
                    const archived = Boolean(it.archived_at)
                    const plan = reorderPlans.get(it.id)
                        const lowStock = isItemLowStock(it, plan)
                    return (
                      <div
                        key={it.id}
                        className={`space-y-2 p-3.5 ${archived ? 'opacity-60' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 space-y-1">
                            <p className="font-semibold leading-snug">{it.name}</p>
                            {lowStock && (
                              <Badge className="border-transparent bg-warning-muted text-warning">
                                Perlu pesan ulang
                              </Badge>
                            )}
                          </div>
                          <div className="shrink-0 text-right">
                            <span className="font-bold tabular-nums">
                              {it.stock} {it.unit}
                            </span>
                            {plan && plan.point > 0 && (
                              <p className="text-[11px] text-muted-foreground tabular-nums">
                                Pesan ulang di: {plan.point} {it.unit}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                          <span>{it.category_name}</span>
                          <span>Acuan: {formatIDR(it.ref_price)}</span>
                        </div>
                        {hasCost && (
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="text-muted-foreground">
                              Nilai stok
                              {it.avg_cost != null &&
                                ` (${formatIDR(it.avg_cost)}/${it.unit})`}
                            </span>
                            <span className="flex items-center gap-1.5 font-semibold tabular-nums">
                              {it.avg_cost_is_estimate && <EstimateBadge />}
                              {formatIDR(calcStockValue(it))}
                            </span>
                          </div>
                        )}
                        {plan && plan.source !== 'off' && !archived && (
                          <p className="text-[11px] text-muted-foreground">
                            {describeReorderPlan(plan, it.unit)}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-2">
                          {lowStock && (
                            <Button
                              type="button"
                              size="sm"
                              onClick={() => goCreatePrForItem(it.id)}
                            >
                              Buat permintaan
                            </Button>
                          )}
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openStockHistory(it.id)}
                          >
                            Mutasi
                          </Button>
                          {archived ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => void handleRestore(it)}
                            >
                              Pulihkan
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openEditItem(it)}
                            >
                              Ubah
                            </Button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </FadeIn>

      {hasCost && (
        <FadeIn>
          <Card className="overflow-hidden">
            <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b border-border py-3.5">
              <CardTitle className="text-base font-semibold">
                Laba kotor per barang
              </CardTitle>
              <Select
                value={profitPeriod}
                onValueChange={(v) => setProfitPeriod(v as ProfitPeriod)}
              >
                <SelectTrigger className="w-36" aria-label="Periode laba kotor">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="month">Bulan ini</SelectItem>
                  <SelectItem value="year">Tahun ini</SelectItem>
                  <SelectItem value="all">Semua</SelectItem>
                </SelectContent>
              </Select>
            </CardHeader>
            <CardContent className="p-0">
              {profitRows.length === 0 ? (
                <p className="px-4 py-8 text-center text-sm text-muted-foreground">
                  Belum ada Nota yang memilih Barang pada periode ini.
                </p>
              ) : (
                <div className="divide-y divide-border">
                  {profitRows.map((r) => (
                    <div
                      key={r.itemId}
                      className="flex items-start justify-between gap-3 px-4 py-3"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold leading-snug">{r.name}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground tabular-nums">
                          Terjual {r.qty} {r.unit} · Jual {formatIDR(r.revenue)} ·
                          Harga beli {formatIDR(r.cost)}
                        </p>
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <span
                          className={`font-semibold tabular-nums ${
                            r.profit < 0
                              ? 'text-expense-foreground'
                              : 'text-income-foreground'
                          }`}
                        >
                          {fmtNet(r.profit)}
                        </span>
                        {r.isEstimate && <EstimateBadge />}
                      </div>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-3 bg-muted/40 px-4 py-3 text-sm font-semibold">
                    <span>Total</span>
                    <span className="tabular-nums">{fmtNet(profitTotal)}</span>
                  </div>
                </div>
              )}
              <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
                Dari Nota aktif, lunas maupun belum. Setelah diskon, tanpa PPN.
                Hanya laporan, tidak menambah transaksi.
              </p>
            </CardContent>
          </Card>
        </FadeIn>
      )}

      {/* Dialog Tambah / Ubah Barang */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? 'Ubah Barang' : 'Tambah Barang'}</DialogTitle>
            <DialogDescription>
              Harga acuan dipakai untuk membandingkan penawaran vendor.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveItem} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="b-name">Nama barang</Label>
              <Input
                id="b-name"
                value={bName}
                onChange={(e) => {
                  setBName(e.target.value)
                  if (bErr) setBErr(null)
                }}
                placeholder="mis. Pupuk Urea 50 kg"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="b-cat">Kategori</Label>
                <Select value={bCategory} onValueChange={setBCategory}>
                  <SelectTrigger id="b-cat">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {categoryChoices.map((c) => (
                      <SelectItem key={c} value={c}>
                        {c}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-unit">Satuan</Label>
                <Select value={bUnit} onValueChange={setBUnit}>
                  <SelectTrigger id="b-unit">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ITEM_UNITS.map((u) => (
                      <SelectItem key={u} value={u}>
                        {u}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="b-price">Harga acuan (Rp)</Label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
                    Rp
                  </span>
                  <Input
                    id="b-price"
                    type="text"
                    inputMode="decimal"
                    value={bPriceRaw}
                    onChange={(e) => {
                      setBPriceRaw(formatNominalDraft(e.target.value))
                      if (bErr) setBErr(null)
                    }}
                    placeholder="mis. 100.000"
                    className="pl-9 tabular-nums"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="b-stock">
                  {editing ? 'Stok saat ini' : 'Stok awal'}
                </Label>
                <Input
                  id="b-stock"
                  type="text"
                  inputMode="decimal"
                  disabled={Boolean(editing)}
                  value={bStockRaw}
                  onChange={(e) => {
                    setBStockRaw(e.target.value)
                    if (bErr) setBErr(null)
                  }}
                  placeholder="0"
                  className="tabular-nums"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="b-min-stock">Stok minimum / pengaman (0 = tidak dipantau)</Label>
              <Input
                id="b-min-stock"
                type="text"
                inputMode="decimal"
                value={bMinStockRaw}
                onChange={(e) => {
                  setBMinStockRaw(e.target.value)
                  if (bErr) setBErr(null)
                }}
                placeholder="0"
                className="tabular-nums"
              />
            </div>
            {bErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {bErr}
              </p>
            )}
            <DialogFooter className="gap-2 sm:justify-between">
              {editing && !editing.archived_at ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-expense-foreground hover:bg-expense-muted"
                  onClick={() => setArchiveTarget(editing)}
                >
                  Arsipkan
                </Button>
              ) : (
                <span />
              )}
              <div className="flex gap-2">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setFormOpen(false)}
                >
                  Batal
                </Button>
                <Button type="submit" disabled={saving}>
                  {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                  Simpan
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog Barang Keluar */}
      <Dialog open={outOpen} onOpenChange={setOutOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Barang Keluar</DialogTitle>
            <DialogDescription>
              Kurangi stok untuk pemakaian, penjualan, atau barang rusak. Tidak
              membuat transaksi uang atau Nota.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveStockOut} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="out-item">Barang</Label>
              <Select
                value={outItemId}
                onValueChange={(v) => {
                  setOutItemId(v)
                  if (outErr) setOutErr(null)
                }}
              >
                <SelectTrigger id="out-item">
                  <SelectValue placeholder="Pilih barang" />
                </SelectTrigger>
                <SelectContent>
                  {activeItems.map((it) => (
                    <SelectItem key={it.id} value={it.id}>
                      {it.name} (stok: {it.stock} {it.unit})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="out-qty">
                  Jumlah{outItem ? ` (${outItem.unit})` : ''}
                </Label>
                <Input
                  id="out-qty"
                  type="text"
                  inputMode="decimal"
                  value={outQtyRaw}
                  onChange={(e) => {
                    setOutQtyRaw(e.target.value)
                    if (outErr) setOutErr(null)
                  }}
                  placeholder="1"
                  className="tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="out-date">Tanggal</Label>
                <Input
                  id="out-date"
                  type="date"
                  value={outDate}
                  onChange={(e) => {
                    setOutDate(e.target.value)
                    if (outErr) setOutErr(null)
                  }}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="out-reason">Alasan</Label>
              <Select
                value={outReason}
                onValueChange={(v) => setOutReason(v as StockOutReason)}
              >
                <SelectTrigger id="out-reason">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {STOCK_OUT_REASONS.map((r) => (
                    <SelectItem key={r.value} value={r.value}>
                      {r.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {outReason === 'sale' && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-muted px-3 py-2 text-xs text-warning">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Sudah dibuatkan Nota yang memilih Barang ini? Jangan dicatat
                  lagi di sini, karena stoknya sudah dipotong oleh Nota.
                </span>
              </div>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="out-note">Catatan (opsional)</Label>
              <Input
                id="out-note"
                value={outNote}
                onChange={(e) => setOutNote(e.target.value)}
                placeholder="mis. Pemupukan blok selatan"
              />
            </div>
            {outItem && outPreview && (
              <div
                className={`rounded-lg border px-3 py-2 text-xs tabular-nums ${
                  outPreview.valid
                    ? 'border-border bg-muted/50 text-muted-foreground'
                    : 'border-expense/40 bg-expense-muted text-expense-foreground'
                }`}
              >
                {outPreview.valid ? (
                  <>
                    Stok saat ini: {outItem.stock} {outItem.unit} · Sisa setelah
                    keluar: <strong>{outPreview.stockAfter}</strong>{' '}
                    {outItem.unit}
                  </>
                ) : (
                  outPreview.error
                )}
              </div>
            )}
            {outErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {outErr}
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOutOpen(false)}
                disabled={savingOut}
              >
                Batal
              </Button>
              <Button type="submit" disabled={savingOut}>
                {savingOut && <Loader2 className="h-4 w-4 animate-spin" />}
                Simpan keluar
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog Stok Opname */}
      <Dialog open={opnOpen} onOpenChange={setOpnOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Stok Opname</DialogTitle>
            <DialogDescription>
              Isi jumlah stok fisik hasil hitung ulang; selisih dengan stok
              sistem dicatat otomatis.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveStockOpname} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="opn-item">Barang</Label>
              <Select
                value={opnItemId}
                onValueChange={(v) => {
                  setOpnItemId(v)
                  const target = activeItems.find((i) => i.id === v)
                  if (target) setOpnPhysRaw(String(target.stock))
                  if (opnErr) setOpnErr(null)
                }}
              >
                <SelectTrigger id="opn-item">
                  <SelectValue placeholder="Pilih barang" />
                </SelectTrigger>
                <SelectContent>
                  {activeItems.map((it) => (
                    <SelectItem key={it.id} value={it.id}>
                      {it.name} (sistem: {it.stock} {it.unit})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="opn-phys">
                  Stok fisik{opnItem ? ` (${opnItem.unit})` : ''}
                </Label>
                <Input
                  id="opn-phys"
                  type="text"
                  inputMode="decimal"
                  value={opnPhysRaw}
                  onChange={(e) => {
                    setOpnPhysRaw(e.target.value)
                    if (opnErr) setOpnErr(null)
                  }}
                  placeholder="0"
                  className="tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="opn-date">Tanggal</Label>
                <Input
                  id="opn-date"
                  type="date"
                  value={opnDate}
                  onChange={(e) => {
                    setOpnDate(e.target.value)
                    if (opnErr) setOpnErr(null)
                  }}
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="opn-note">Catatan (opsional)</Label>
              <Input
                id="opn-note"
                value={opnNote}
                onChange={(e) => setOpnNote(e.target.value)}
                placeholder="mis. Hitung ulang bulanan"
              />
            </div>
            {opnItem && opnPreview && (
              <div className="rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs text-muted-foreground tabular-nums">
                Stok sistem: {opnItem.stock} {opnItem.unit} · Selisih:{' '}
                <strong
                  className={
                    opnPreview.delta > 0
                      ? 'text-income-foreground'
                      : opnPreview.delta < 0
                        ? 'text-expense-foreground'
                        : 'text-foreground'
                  }
                >
                  {opnPreview.delta > 0
                    ? `+${opnPreview.delta}`
                    : opnPreview.delta < 0
                      ? `−${Math.abs(opnPreview.delta)}`
                      : '0 (Sesuai)'}
                </strong>{' '}
                {opnItem.unit}
              </div>
            )}
            {opnErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {opnErr}
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setOpnOpen(false)}
                disabled={savingOpn}
              >
                Batal
              </Button>
              <Button type="submit" disabled={savingOpn}>
                {savingOpn && <Loader2 className="h-4 w-4 animate-spin" />}
                Simpan opname
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog Riwayat / Mutasi Stok */}
      <Dialog open={stockModalOpen} onOpenChange={setStockModalOpen}>
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {stockFocusItem ? `Mutasi: ${stockFocusItem.name}` : 'Riwayat Stok'}
            </DialogTitle>
            <DialogDescription>
              {stockFocusItem
                ? `Stok saat ini: ${stockFocusItem.stock} ${stockFocusItem.unit}${
                    Number(stockFocusItem.min_stock ?? 0) > 0
                      ? ` · Stok minimum: ${stockFocusItem.min_stock} ${stockFocusItem.unit}`
                      : ''
                  }`
                : 'Semua mutasi stok awal, penerimaan, Nota, barang keluar, opname, dan pembatalan.'}
            </DialogDescription>
          </DialogHeader>
          {stockFocusItem && !stockFocusItem.archived_at && !stockSchemaMissing && (
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openStockOut(stockFocusItem.id)}
              >
                <PackageMinus className="h-4 w-4" />
                Barang keluar
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => openStockOpname(stockFocusItem.id)}
              >
                <ClipboardCheck className="h-4 w-4" />
                Stok opname
              </Button>
            </div>
          )}
          {ledgerRows.length === 0 ? (
            <p className="rounded-lg border border-border bg-muted/40 p-6 text-center text-xs text-muted-foreground">
              Belum ada riwayat mutasi stok.
            </p>
          ) : (
            <>
              <div className="hidden rounded-lg border border-border md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Tanggal</TableHead>
                      <TableHead>Barang</TableHead>
                      <TableHead>Referensi &amp; Keterangan</TableHead>
                      <TableHead className="text-right">Perubahan</TableHead>
                      <TableHead className="text-right">Stok akhir</TableHead>
                      <TableHead className="text-right">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ledgerRows.map((row) => {
                      const mov = row.movement
                      return (
                        <TableRow key={row.id}>
                          <TableCell className="whitespace-nowrap text-muted-foreground">
                            {formatDateShortID(row.date)}
                          </TableCell>
                          <TableCell className="font-medium">
                            {row.itemName}
                          </TableCell>
                          <TableCell>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium">{row.ref_code}</span>
                              <Badge variant="outline" className="text-[11px]">
                                {ledgerTypeLabel(row.ref_type)}
                              </Badge>
                              {mov?.voided_at && (
                                <Badge className="border-transparent bg-expense-muted text-[11px] text-expense-foreground">
                                  Dibatalkan
                                </Badge>
                              )}
                            </div>
                            {row.note && (
                              <p className="mt-0.5 text-xs text-muted-foreground">
                                {row.note}
                              </p>
                            )}
                          </TableCell>
                          <TableCell
                            className={`text-right font-semibold tabular-nums ${
                              row.delta > 0
                                ? 'text-income-foreground'
                                : row.delta < 0
                                  ? 'text-expense-foreground'
                                  : 'text-muted-foreground'
                            }`}
                          >
                            {row.delta > 0 ? '+' : row.delta < 0 ? '−' : ''}
                            {Math.abs(row.delta)}
                          </TableCell>
                          <TableCell className="text-right font-semibold tabular-nums">
                            {row.stock_after}
                          </TableCell>
                          <TableCell className="text-right">
                            {mov && !mov.voided_at ? (
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                className="text-expense-foreground hover:bg-expense-muted"
                                onClick={() => openVoidMovement(mov)}
                              >
                                Batalkan
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                —
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>
              <div className="space-y-2 md:hidden">
                {ledgerRows.map((row) => {
                  const mov = row.movement
                  return (
                    <div
                      key={row.id}
                      className="space-y-1.5 rounded-lg border border-border p-3"
                    >
                      <div className="flex justify-between gap-2">
                        <span className="font-semibold">{row.itemName}</span>
                        <span
                          className={`font-bold tabular-nums ${
                            row.delta > 0
                              ? 'text-income-foreground'
                              : row.delta < 0
                                ? 'text-expense-foreground'
                                : 'text-muted-foreground'
                          }`}
                        >
                          {row.delta > 0 ? '+' : row.delta < 0 ? '−' : ''}
                          {Math.abs(row.delta)}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                        <span>
                          {formatDateShortID(row.date)} · {row.ref_code}
                        </span>
                        <Badge variant="outline" className="text-[11px]">
                          {ledgerTypeLabel(row.ref_type)}
                        </Badge>
                        {mov?.voided_at && (
                          <Badge className="border-transparent bg-expense-muted text-[11px] text-expense-foreground">
                            Dibatalkan
                          </Badge>
                        )}
                      </div>
                      {row.note && (
                        <p className="text-xs text-muted-foreground">
                          {row.note}
                        </p>
                      )}
                      <div className="flex items-center justify-between gap-2 pt-0.5 text-xs">
                        <span className="text-muted-foreground tabular-nums">
                          Akhir: {row.stock_after} {row.itemUnit}
                        </span>
                        {mov && !mov.voided_at && (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="text-expense-foreground hover:bg-expense-muted"
                            onClick={() => openVoidMovement(mov)}
                          >
                            Batalkan
                          </Button>
                        )}
                      </div>
                    </div>
                  )
                })}
              </div>
            </>
          )}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => setStockModalOpen(false)}
            >
              Tutup
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Dialog Alasan Batalkan Mutasi Stok */}
      <Dialog
        open={Boolean(voidTarget)}
        onOpenChange={(o) => {
          if (!o) {
            setVoidTarget(null)
            setVoidErr(null)
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Batalkan {voidTarget?.number}?</DialogTitle>
            <DialogDescription>
              Riwayat lama tidak dihapus. Sistem akan mencatat baris pembalik dan
              mengembalikan perubahan stok.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmVoidMovement} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="void-mov-reason">Alasan pembatalan</Label>
              <Textarea
                id="void-mov-reason"
                rows={3}
                value={voidReason}
                onChange={(e) => {
                  setVoidReason(e.target.value)
                  if (voidErr) setVoidErr(null)
                }}
                placeholder="mis. Salah pilih barang atau salah hitung"
              />
            </div>
            {voidErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {voidErr}
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setVoidTarget(null)}
                disabled={savingVoid}
              >
                Tutup
              </Button>
              <Button
                type="submit"
                variant="destructive"
                disabled={savingVoid}
              >
                {savingVoid && <Loader2 className="h-4 w-4 animate-spin" />}
                Batalkan mutasi
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(archiveTarget)}
        onOpenChange={(o) => {
          if (!o) setArchiveTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Arsipkan {archiveTarget?.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Histori stok dan pengadaan tetap tersimpan. Barang yang diarsipkan
              tidak muncul di permintaan baru.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => void handleConfirmArchive()}>
              Arsipkan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
