import { useMemo, useState, type FormEvent } from 'react'
import { History, Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { useProcurement } from '@/hooks/useProcurement'
import type { ProcItem } from '@/types'
import {
  formatDateShortID,
  formatIDR,
  formatNominalDraft,
  groupThousands,
  parseNominalInput,
} from '@/utils/format'
import { parseQtyInput } from '@/utils/receipt'
import { ItemsSkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn } from '@/components/FadeUp'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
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

export default function ItemsPage() {
  const { activeWorkspace, isBusiness, activeCategories } = useFinanceData()
  const {
    items,
    stockLedger,
    loading,
    error,
    reload,
    createItem,
    updateItem,
    archiveItem,
    restoreItem,
  } = useProcurement(activeWorkspace?.id, isBusiness)

  const [showArchived, setShowArchived] = useState(false)

  // Modal Tambah / Ubah Barang
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<ProcItem | null>(null)
  const [bName, setBName] = useState('')
  const [bCategory, setBCategory] = useState<string>('Pupuk & Bibit')
  const [bUnit, setBUnit] = useState<string>('sak')
  const [bPriceRaw, setBPriceRaw] = useState('100.000')
  const [bStockRaw, setBStockRaw] = useState('0')
  const [bErr, setBErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [archiveTarget, setArchiveTarget] = useState<ProcItem | null>(null)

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

  const visibleItems = useMemo(
    () => items.filter((it) => showArchived || !it.archived_at),
    [items, showArchived],
  )

  const stockFocusItem = useMemo(
    () => (stockItemId ? items.find((i) => i.id === stockItemId) ?? null : null),
    [items, stockItemId],
  )

  const ledgerRows = useMemo(() => {
    const itemMap = new Map(items.map((i) => [i.id, i]))
    return stockLedger
      .filter((entry) => !stockItemId || entry.item_id === stockItemId)
      .map((entry) => ({
        ...entry,
        itemName: itemMap.get(entry.item_id)?.name ?? 'Barang',
      }))
  }, [stockLedger, items, stockItemId])

  function openNewItem() {
    setEditing(null)
    setBName('')
    setBCategory(categoryChoices[0] ?? 'Operasional')
    setBUnit('sak')
    setBPriceRaw('100.000')
    setBStockRaw('0')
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

    const matchedExpCat = expenseCategories.find((c) => c.name === bCategory)
    setSaving(true)
    const err = editing
      ? await updateItem(editing.id, {
          name: bName.trim(),
          category_name: bCategory,
          expense_category_id: matchedExpCat?.id ?? editing.expense_category_id,
          unit: bUnit,
          ref_price: parsedPrice.value,
        })
      : await createItem({
          name: bName.trim(),
          category_name: bCategory,
          expense_category_id: matchedExpCat?.id ?? null,
          unit: bUnit,
          ref_price: parsedPrice.value,
          stock: stockVal,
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

  if (loading) return <ItemsSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-[22px] font-bold tracking-tight md:block">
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
                        <TableHead className="text-right">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleItems.map((it) => {
                        const archived = Boolean(it.archived_at)
                        return (
                          <TableRow
                            key={it.id}
                            className={archived ? 'opacity-60' : ''}
                          >
                            <TableCell className="font-semibold">
                              {it.name}
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {it.category_name}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {formatIDR(it.ref_price)}/{it.unit}
                            </TableCell>
                            <TableCell className="text-right font-semibold tabular-nums">
                              {it.stock} {it.unit}
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1.5">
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
                    return (
                      <div
                        key={it.id}
                        className={`space-y-2 p-3.5 ${archived ? 'opacity-60' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-semibold">{it.name}</span>
                          <span className="font-bold tabular-nums">
                            {it.stock} {it.unit}
                          </span>
                        </div>
                        <div className="flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                          <span>{it.category_name}</span>
                          <span>Acuan: {formatIDR(it.ref_price)}</span>
                        </div>
                        <div className="flex flex-wrap gap-2">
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
                    placeholder="100.000"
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

      {/* Dialog Riwayat / Mutasi Stok */}
      <Dialog open={stockModalOpen} onOpenChange={setStockModalOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>
              {stockFocusItem ? `Mutasi: ${stockFocusItem.name}` : 'Riwayat Stok'}
            </DialogTitle>
            <DialogDescription>
              {stockFocusItem
                ? `Stok saat ini: ${stockFocusItem.stock} ${stockFocusItem.unit}`
                : 'Semua mutasi stok awal, masuk, dan pembatalan.'}
            </DialogDescription>
          </DialogHeader>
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
                      <TableHead>Referensi</TableHead>
                      <TableHead className="text-right">Perubahan</TableHead>
                      <TableHead className="text-right">Stok akhir</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {ledgerRows.map((row) => (
                      <TableRow key={row.id}>
                        <TableCell className="text-muted-foreground">
                          {formatDateShortID(row.date)}
                        </TableCell>
                        <TableCell className="font-medium">
                          {row.itemName}
                        </TableCell>
                        <TableCell>{row.ref_code}</TableCell>
                        <TableCell
                          className={`text-right font-semibold tabular-nums ${
                            row.delta >= 0
                              ? 'text-income-foreground'
                              : 'text-expense-foreground'
                          }`}
                        >
                          {row.delta >= 0 ? '+' : '−'}
                          {Math.abs(row.delta)}
                        </TableCell>
                        <TableCell className="text-right font-semibold tabular-nums">
                          {row.stock_after}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <div className="space-y-2 md:hidden">
                {ledgerRows.map((row) => (
                  <div
                    key={row.id}
                    className="space-y-1 rounded-lg border border-border p-3"
                  >
                    <div className="flex justify-between gap-2">
                      <span className="font-semibold">{row.itemName}</span>
                      <span
                        className={`font-bold tabular-nums ${
                          row.delta >= 0
                            ? 'text-income-foreground'
                            : 'text-expense-foreground'
                        }`}
                      >
                        {row.delta >= 0 ? '+' : '−'}
                        {Math.abs(row.delta)}
                      </span>
                    </div>
                    <div className="flex justify-between text-xs text-muted-foreground">
                      <span>
                        {formatDateShortID(row.date)} · {row.ref_code}
                      </span>
                      <span>Akhir: {row.stock_after}</span>
                    </div>
                  </div>
                ))}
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
