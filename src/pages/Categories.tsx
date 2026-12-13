import { useMemo, useState, type FormEvent } from 'react'
import { Archive, Loader2, Pencil, Plus, RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { fmtIn, fmtOut, formatIDR } from '@/utils/format'
import type { Category, TxType } from '@/types'
import { CategoriesSkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn } from '@/components/FadeUp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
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

const PALETTE = [
  '#5E9FE8',
  '#46A171',
  '#EAC26B',
  '#DE9255',
  '#BF8EDA',
  '#DF84A8',
  '#4FB9C9',
  '#E56458',
  '#7D7A75',
  '#2783DE',
]

export default function CategoriesPage() {
  const {
    categories,
    activeTransactions,
    loading,
    error,
    reloadAll,
    addCategory,
    updateCategory,
    archiveCategory,
    restoreCategory,
  } = useFinanceData()

  const [open, setOpen] = useState(false)
  const [editing, setEditing] = useState<Category | null>(null)
  const [archTarget, setArchTarget] = useState<Category | null>(null)
  const [archiving, setArchiving] = useState(false)
  const [showArchived, setShowArchived] = useState(false)

  const stats = useMemo(() => {
    const map = new Map<string, { count: number; total: number }>()
    activeTransactions.forEach((t) => {
      if (!t.category_id) return
      const cur = map.get(t.category_id) ?? { count: 0, total: 0 }
      cur.count += 1
      cur.total += Number(t.amount)
      map.set(t.category_id, cur)
    })
    return map
  }, [activeTransactions])

  const visible = useMemo(
    () => categories.filter((c) => showArchived || !c.archived_at),
    [categories, showArchived],
  )
  const income = visible.filter((c) => c.type === 'income')
  const expense = visible.filter((c) => c.type === 'expense')

  function closeModal() {
    setOpen(false)
    setEditing(null)
  }

  async function confirmArchive() {
    if (!archTarget) return
    setArchiving(true)
    const err = await archiveCategory(archTarget.id)
    setArchiving(false)
    if (err) {
      toast.error(err)
      return
    }
    toast.success(`Kategori "${archTarget.name}" diarsipkan.`)
    setArchTarget(null)
  }

  async function handleRestore(c: Category) {
    const err = await restoreCategory(c.id)
    if (err) toast.error(err)
    else toast.success(`Kategori "${c.name}" dipulihkan.`)
  }

  if (loading) return <CategoriesSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reloadAll()} />

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-[22px] font-bold tracking-tight md:block">
          Kategori
        </h1>
        <div className="ml-auto flex flex-wrap items-center gap-3 md:ml-0">
          <div className="flex items-center gap-2">
            <Checkbox
              id="chk-show-archived-cats"
              checked={showArchived}
              onCheckedChange={(v) => setShowArchived(Boolean(v))}
            />
            <Label
              htmlFor="chk-show-archived-cats"
              className="cursor-pointer text-xs font-normal text-muted-foreground"
            >
              Tampilkan arsip
            </Label>
          </div>
          <Button
            type="button"
            onClick={() => {
              setEditing(null)
              setOpen(true)
            }}
          >
            <Plus className="h-4 w-4" />
            Tambah kategori
          </Button>
        </div>
      </FadeIn>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <CategoryColumn
          title={`Pengeluaran (${expense.length})`}
          type="expense"
          items={expense}
          stats={stats}
          onEdit={(c) => {
            setEditing(c)
            setOpen(true)
          }}
          onArchive={setArchTarget}
          onRestore={(c) => void handleRestore(c)}
        />
        <CategoryColumn
          title={`Pemasukan (${income.length})`}
          type="income"
          items={income}
          stats={stats}
          onEdit={(c) => {
            setEditing(c)
            setOpen(true)
          }}
          onArchive={setArchTarget}
          onRestore={(c) => void handleRestore(c)}
        />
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
              {editing ? 'Ubah Kategori' : 'Tambah Kategori'}
            </DialogTitle>
            <DialogDescription>
              Kelompokkan transaksi untuk mempermudah filter dan grafik.
            </DialogDescription>
          </DialogHeader>
          <CategoryForm
            key={editing?.id ?? 'new'}
            initial={editing}
            onSubmit={(input) =>
              editing ? updateCategory(editing.id, input) : addCategory(input)
            }
            onDone={() => {
              const wasEdit = Boolean(editing)
              closeModal()
              toast.success(
                wasEdit ? 'Kategori diperbarui.' : 'Kategori ditambahkan.',
              )
            }}
          />
        </DialogContent>
      </Dialog>

      <AlertDialog
        open={Boolean(archTarget)}
        onOpenChange={(v) => {
          if (!v) setArchTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              Arsipkan kategori “{archTarget?.name}”?
            </AlertDialogTitle>
            <AlertDialogDescription>
              Kategori tidak akan muncul saat memilih transaksi baru, tetapi
              transaksi lama dan totalnya tetap utuh dan bisa dipulihkan kapan
              saja.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archiving}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void confirmArchive()
              }}
              disabled={archiving}
            >
              {archiving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Arsipkan
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}

function CategoryColumn({
  title,
  type,
  items,
  stats,
  onEdit,
  onArchive,
  onRestore,
}: {
  title: string
  type: TxType
  items: Category[]
  stats: Map<string, { count: number; total: number }>
  onEdit: (c: Category) => void
  onArchive: (c: Category) => void
  onRestore: (c: Category) => void
}) {
  return (
    <FadeIn>
      <Card className="overflow-hidden">
        <CardHeader className="border-b border-border py-3.5">
          <CardTitle
            className={`text-sm font-semibold ${
              type === 'income'
                ? 'text-income-foreground'
                : 'text-expense-foreground'
            }`}
          >
            {title}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {items.length === 0 ? (
            <p className="px-4 py-10 text-center text-sm text-muted-foreground">
              Belum ada kategori.
            </p>
          ) : (
            <>
              <div className="hidden md:block">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Kategori</TableHead>
                      <TableHead className="text-right">Jumlah</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                      <TableHead className="text-right">Aksi</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {items.map((c) => {
                      const st = stats.get(c.id) ?? { count: 0, total: 0 }
                      const archived = Boolean(c.archived_at)
                      return (
                        <TableRow
                          key={c.id}
                          className={archived ? 'opacity-60' : ''}
                        >
                          <TableCell>
                            <span className="flex items-center gap-2 font-medium">
                              <span
                                className="h-2.5 w-2.5 shrink-0 rounded-full"
                                style={{ backgroundColor: c.color }}
                              />
                              <span className="truncate">{c.name}</span>
                              {archived && (
                                <Badge variant="secondary">Arsip</Badge>
                              )}
                            </span>
                          </TableCell>
                          <TableCell className="text-right tabular-nums text-muted-foreground">
                            {st.count}
                          </TableCell>
                          <TableCell
                            className={`text-right font-semibold tabular-nums ${
                              type === 'income'
                                ? 'text-income-foreground'
                                : 'text-expense-foreground'
                            }`}
                          >
                            {type === 'income'
                              ? fmtIn(st.total)
                              : fmtOut(st.total)}
                          </TableCell>
                          <TableCell className="text-right">
                            {archived ? (
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => onRestore(c)}
                              >
                                <RotateCcw className="h-3.5 w-3.5" />
                                Pulihkan
                              </Button>
                            ) : (
                              <div className="inline-flex items-center gap-1">
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => onEdit(c)}
                                  aria-label={`Ubah ${c.name}`}
                                >
                                  <Pencil className="h-4 w-4" />
                                </Button>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  onClick={() => onArchive(c)}
                                  aria-label={`Arsipkan ${c.name}`}
                                  className="text-muted-foreground hover:text-foreground"
                                >
                                  <Archive className="h-4 w-4" />
                                </Button>
                              </div>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })}
                  </TableBody>
                </Table>
              </div>

              <div className="divide-y divide-border md:hidden">
                {items.map((c) => {
                  const st = stats.get(c.id) ?? { count: 0, total: 0 }
                  const archived = Boolean(c.archived_at)
                  return (
                    <div
                      key={c.id}
                      className={`space-y-2 p-3 ${archived ? 'opacity-60' : ''}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex min-w-0 items-center gap-2">
                          <span
                            className="h-2.5 w-2.5 shrink-0 rounded-full"
                            style={{ backgroundColor: c.color }}
                          />
                          <span className="truncate text-sm font-semibold">
                            {c.name}
                          </span>
                          {archived && <Badge variant="secondary">Arsip</Badge>}
                        </span>
                        <span
                          className={`shrink-0 text-sm font-semibold tabular-nums ${
                            type === 'income'
                              ? 'text-income-foreground'
                              : 'text-expense-foreground'
                          }`}
                        >
                          {formatIDR(st.total)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs text-muted-foreground">
                          {st.count} transaksi
                        </span>
                        {archived ? (
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            className="h-11 px-3"
                            onClick={() => onRestore(c)}
                          >
                            Pulihkan
                          </Button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-11 px-3"
                              onClick={() => onEdit(c)}
                            >
                              Ubah
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              className="h-11 px-3"
                              onClick={() => onArchive(c)}
                            >
                              Arsipkan
                            </Button>
                          </div>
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
  )
}

function CategoryForm({
  initial,
  onSubmit,
  onDone,
}: {
  initial?: Category | null
  onSubmit: (input: {
    name: string
    type: TxType
    color: string
  }) => Promise<string | null>
  onDone: () => void
}) {
  const [name, setName] = useState(initial?.name ?? '')
  const [type, setType] = useState<TxType>(initial?.type ?? 'expense')
  const [color, setColor] = useState(initial?.color ?? PALETTE[0])
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    if (!name.trim()) {
      setError('Nama kategori wajib diisi.')
      return
    }
    setSaving(true)
    const err = await onSubmit({ name: name.trim(), type, color })
    setSaving(false)
    if (err) {
      setError(err)
      return
    }
    onDone()
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <Tabs
        value={type}
        onValueChange={(v) => setType(v as TxType)}
        className="w-full"
      >
        <TabsList className="grid w-full grid-cols-2">
          <TabsTrigger value="expense">Pengeluaran</TabsTrigger>
          <TabsTrigger value="income">Pemasukan</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="space-y-1.5">
        <Label htmlFor="cat-name">Nama kategori</Label>
        <Input
          id="cat-name"
          value={name}
          onChange={(e) => {
            setName(e.target.value)
            if (error) setError(null)
          }}
          placeholder="mis. Gaji, Makan, Transport"
          aria-invalid={Boolean(error)}
        />
      </div>

      <div className="space-y-2">
        <Label>Warna</Label>
        <div className="flex flex-wrap gap-2">
          {PALETTE.map((c) => {
            const active = color === c
            return (
              <Button
                key={c}
                type="button"
                variant="outline"
                size="icon"
                onClick={() => setColor(c)}
                aria-label={`Warna ${c}`}
                className={`h-9 w-9 rounded-full p-0 ${
                  active ? 'ring-2 ring-primary ring-offset-2' : ''
                }`}
                style={{ backgroundColor: c }}
              />
            )
          })}
        </div>
      </div>

      {error && (
        <p className="rounded-md bg-expense-muted px-3 py-2 text-xs font-medium text-expense-foreground">
          {error}
        </p>
      )}

      <DialogFooter>
        <Button type="submit" disabled={saving} className="w-full sm:w-auto">
          {saving && <Loader2 className="h-4 w-4 animate-spin" />}
          {initial ? 'Simpan Perubahan' : 'Tambah Kategori'}
        </Button>
      </DialogFooter>
    </form>
  )
}
