import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Loader2, Trash2 } from 'lucide-react'
import type {
  Category,
  Transaction,
  TransactionInput,
  TxType,
} from '@/types'
import {
  formatNominalDraft,
  groupThousands,
  parseNominalInput,
  todayISO,
} from '@/utils/format'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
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

interface Props {
  categories: Category[]
  initial?: Transaction | null
  defaultDate?: string
  /** Daftar catatan yang pernah dipakai, dikelompokkan per tipe (untuk autofill). */
  noteSuggestions?: Record<TxType, string[]>
  onSubmit: (input: TransactionInput) => Promise<string | null>
  onDone: () => void
  onDelete?: () => Promise<void> | void
}

const NONE_CATEGORY = '__none__'

export default function TransactionForm({
  categories,
  initial,
  defaultDate,
  noteSuggestions,
  onSubmit,
  onDone,
  onDelete,
}: Props) {
  const [type, setType] = useState<TxType>(initial?.type ?? 'expense')
  const [amountRaw, setAmountRaw] = useState<string>(
    initial ? groupThousands(String(Math.round(initial.amount))) : '',
  )
  const [categoryId, setCategoryId] = useState<string>(
    initial?.category_id || NONE_CATEGORY,
  )
  const [date, setDate] = useState<string>(
    initial?.date ?? defaultDate ?? todayISO(),
  )
  const [note, setNote] = useState<string>(initial?.note ?? '')
  const [showSug, setShowSug] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)

  const options = categories.filter((c) => c.type === type)

  const noteMatches = useMemo(() => {
    const q = note.trim().toLowerCase()
    if (!q) return []
    const pool = noteSuggestions?.[type] ?? []
    const seen = new Set<string>()
    const res: string[] = []
    for (const s of pool) {
      const low = s.toLowerCase()
      if (low === q || !low.includes(q) || seen.has(low)) continue
      seen.add(low)
      res.push(s)
      if (res.length >= 6) break
    }
    return res
  }, [note, type, noteSuggestions])

  useEffect(() => {
    if (
      categoryId !== NONE_CATEGORY &&
      !options.some((c) => c.id === categoryId)
    ) {
      setCategoryId(NONE_CATEGORY)
    }
  }, [type]) // eslint-disable-line react-hooks/exhaustive-deps

  async function handleConfirmDelete() {
    if (!onDelete) return
    setDeleting(true)
    try {
      await onDelete()
      setConfirmOpen(false)
    } finally {
      setDeleting(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const parsed = parseNominalInput(amountRaw, false)
    if (!parsed.valid) {
      setError(parsed.error ?? 'Nominal tidak valid.')
      return
    }
    setSaving(true)
    const err = await onSubmit({
      type,
      amount: parsed.value,
      category_id: categoryId === NONE_CATEGORY ? null : categoryId,
      note: note.trim() || undefined,
      date,
    })
    setSaving(false)
    if (err) {
      setError(err)
      return
    }
    onDone()
  }

  return (
    <>
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <Tabs
          value={type}
          onValueChange={(v) => setType(v as TxType)}
          className="w-full"
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="expense">− Pengeluaran</TabsTrigger>
            <TabsTrigger value="income">+ Pemasukan</TabsTrigger>
          </TabsList>
        </Tabs>

        <div className="space-y-1.5">
          <Label htmlFor="tx-amount">Nominal (Rp)</Label>
          <div className="relative">
            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
              Rp
            </span>
            <Input
              id="tx-amount"
              type="text"
              inputMode="decimal"
              autoComplete="off"
              value={amountRaw}
              onChange={(e) => {
                setAmountRaw(formatNominalDraft(e.target.value))
                if (error) setError(null)
              }}
              placeholder="0"
              aria-invalid={Boolean(error)}
              className="pl-9 font-medium tabular-nums"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="tx-category">Kategori</Label>
            <Select value={categoryId} onValueChange={setCategoryId}>
              <SelectTrigger id="tx-category">
                <SelectValue placeholder="Pilih kategori" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_CATEGORY}>Tanpa kategori</SelectItem>
                {options.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {options.length === 0 && (
              <p className="text-xs text-muted-foreground">
                Belum ada kategori{' '}
                {type === 'expense' ? 'pengeluaran' : 'pemasukan'}.
              </p>
            )}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tx-date">Tanggal</Label>
            <Input
              id="tx-date"
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="tx-note">Catatan (opsional)</Label>
          <div className="relative">
            <Textarea
              id="tx-note"
              value={note}
              onChange={(e) => {
                setNote(e.target.value)
                setShowSug(true)
              }}
              onFocus={() => setShowSug(true)}
              onBlur={() => window.setTimeout(() => setShowSug(false), 120)}
              rows={2}
              placeholder="mis. Belanja bulanan"
              className="resize-none"
            />
            {showSug && noteMatches.length > 0 && (
              <div className="absolute z-20 mt-1 max-h-44 w-full overflow-auto rounded-md border border-border bg-popover p-1 shadow-md">
                {noteMatches.map((s) => (
                  <Button
                    key={s}
                    type="button"
                    variant="ghost"
                    size="sm"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => {
                      setNote(s)
                      setShowSug(false)
                    }}
                    className="w-full justify-start truncate font-normal"
                  >
                    {s}
                  </Button>
                ))}
              </div>
            )}
          </div>
          {showSug && noteMatches.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Pilih salah satu untuk melengkapi otomatis dari catatan
              sebelumnya.
            </p>
          )}
        </div>

        {error && (
          <p className="rounded-md bg-expense-muted px-3 py-2 text-xs font-medium text-expense-foreground">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          {initial && onDelete && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => setConfirmOpen(true)}
              disabled={saving || deleting}
              className="mr-auto text-expense-foreground hover:bg-expense-muted hover:text-expense-foreground"
            >
              <Trash2 className="h-4 w-4" />
              Hapus
            </Button>
          )}
          <Button type="submit" disabled={saving || deleting} className="min-w-28">
            {saving && <Loader2 className="h-4 w-4 animate-spin" />}
            {initial ? 'Simpan' : 'Tambah Transaksi'}
          </Button>
        </div>
      </form>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Hapus transaksi ini?</AlertDialogTitle>
            <AlertDialogDescription>
              Tindakan ini tidak dapat dibatalkan dan akan langsung memengaruhi
              saldo periode terkait.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleting}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void handleConfirmDelete()
              }}
              disabled={deleting}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {deleting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Hapus
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
