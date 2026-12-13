import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Ban, Loader2 } from 'lucide-react'
import type {
  Category,
  PaymentMethod,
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
import { Badge } from '@/components/ui/badge'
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'

interface Props {
  categories: Category[]
  allCategories?: Category[]
  initial?: Transaction | null
  defaultDate?: string
  isBusiness?: boolean
  linkedReceiptNumber?: string | null
  linkedPoNumber?: string | null
  noteSuggestions?: Record<TxType, string[]>
  onSubmit: (input: TransactionInput) => Promise<string | null>
  onDone: () => void
  onVoid?: (reason: string) => Promise<void> | void
}

const NONE_CATEGORY = '__none__'

export default function TransactionForm({
  categories,
  allCategories,
  initial,
  defaultDate,
  isBusiness = false,
  linkedReceiptNumber,
  linkedPoNumber,
  noteSuggestions,
  onSubmit,
  onDone,
  onVoid,
}: Props) {
  const isVoided = Boolean(initial?.voided_at)
  const isReceiptLinked = Boolean(linkedReceiptNumber)
  const isPoLinked = Boolean(linkedPoNumber)
  const isDocLinked = isReceiptLinked || isPoLinked
  const lockTypeAndAmount = isVoided || isDocLinked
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
  const [counterparty, setCounterparty] = useState<string>(
    initial?.counterparty ?? '',
  )
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>(
    initial?.payment_method ?? 'cash',
  )
  const [note, setNote] = useState<string>(initial?.note ?? '')
  const [showSug, setShowSug] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Dialog pembatalan wajib alasan (Aturan 6.11)
  const [voidOpen, setVoidOpen] = useState(false)
  const [voidReason, setVoidReason] = useState('')
  const [voidErr, setVoidErr] = useState<string | null>(null)
  const [voiding, setVoiding] = useState(false)

  const options = useMemo(() => {
    const active = categories.filter((c) => !c.archived_at && c.type === type)
    if (
      initial?.category_id &&
      !active.some((c) => c.id === initial.category_id)
    ) {
      const legacy = (allCategories ?? categories).find(
        (c) => c.id === initial.category_id && c.type === type,
      )
      if (legacy) return [legacy, ...active]
    }
    return active
  }, [categories, allCategories, initial?.category_id, type])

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

  async function handleConfirmVoid(e: FormEvent) {
    e.preventDefault()
    if (!onVoid) return
    const clean = voidReason.trim()
    if (!clean) {
      setVoidErr('Alasan pembatalan wajib diisi.')
      return
    }
    setVoidErr(null)
    setVoiding(true)
    try {
      await onVoid(clean)
      setVoidOpen(false)
    } finally {
      setVoiding(false)
    }
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    if (isVoided) return
    setError(null)
    const parsed = parseNominalInput(amountRaw, false)
    if (!parsed.valid) {
      setError(parsed.error ?? 'Nominal tidak valid.')
      return
    }
    const finalType = isDocLinked && initial ? initial.type : type
    const finalAmount =
      isDocLinked && initial ? initial.amount : parsed.value
    setSaving(true)
    const err = await onSubmit({
      type: finalType,
      amount: finalAmount,
      category_id: categoryId === NONE_CATEGORY ? null : categoryId,
      note: note.trim() || undefined,
      date,
      ...(isBusiness
        ? {
            counterparty: counterparty.trim() || null,
            payment_method: paymentMethod,
          }
        : {}),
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
        {isVoided && (
          <div className="space-y-1 rounded-md border border-expense/30 bg-expense-muted p-3 text-xs">
            <div className="flex items-center gap-2">
              <Badge
                variant="outline"
                className="border-transparent bg-background text-expense-foreground"
              >
                Dibatalkan
              </Badge>
              <span className="font-medium text-expense-foreground">
                Transaksi tidak ikut total &amp; saldo
              </span>
            </div>
            {initial?.void_reason && (
              <p className="text-muted-foreground">
                Alasan: {initial.void_reason}
              </p>
            )}
          </div>
        )}

        {isReceiptLinked && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="bg-background font-semibold">
                {linkedReceiptNumber}
              </Badge>
              <span className="font-medium text-foreground">
                Transaksi dari nota lunas
              </span>
            </div>
            <span className="text-muted-foreground">
              Tipe dan nominal dikunci
            </span>
          </div>
        )}

        {!isReceiptLinked && isPoLinked && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-secondary/50 px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <Badge variant="outline" className="bg-background font-semibold">
                {linkedPoNumber}
              </Badge>
              <span className="font-medium text-foreground">
                Transaksi dari pembayaran PO
              </span>
            </div>
            <span className="text-muted-foreground">
              Tipe dan nominal dikunci
            </span>
          </div>
        )}

        <Tabs
          value={type}
          onValueChange={(v) => {
            if (!lockTypeAndAmount) setType(v as TxType)
          }}
          className="w-full"
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="expense" disabled={lockTypeAndAmount}>
              − Pengeluaran
            </TabsTrigger>
            <TabsTrigger value="income" disabled={lockTypeAndAmount}>
              + Pemasukan
            </TabsTrigger>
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
              disabled={lockTypeAndAmount}
              readOnly={isDocLinked}
              value={amountRaw}
              onChange={(e) => {
                if (lockTypeAndAmount) return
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
            <Select
              value={categoryId}
              onValueChange={setCategoryId}
              disabled={isVoided}
            >
              <SelectTrigger id="tx-category">
                <SelectValue placeholder="Pilih kategori" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE_CATEGORY}>Tanpa kategori</SelectItem>
                {options.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.name}
                    {c.archived_at ? ' (Arsip)' : ''}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="tx-date">Tanggal</Label>
            <Input
              id="tx-date"
              type="date"
              required
              disabled={isVoided}
              value={date}
              onChange={(e) => setDate(e.target.value)}
            />
          </div>
        </div>

        {isBusiness && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="tx-party">Pelanggan / Pemasok</Label>
              <Input
                id="tx-party"
                disabled={isVoided}
                value={counterparty}
                onChange={(e) => setCounterparty(e.target.value)}
                placeholder="Opsional"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="tx-method">Metode bayar</Label>
              <Select
                value={paymentMethod}
                onValueChange={(v) => setPaymentMethod(v as PaymentMethod)}
                disabled={isVoided}
              >
                <SelectTrigger id="tx-method">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="cash">Tunai</SelectItem>
                  <SelectItem value="qris">QRIS</SelectItem>
                  <SelectItem value="transfer">Transfer</SelectItem>
                  <SelectItem value="other">Lainnya</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        )}

        <div className="space-y-1.5">
          <Label htmlFor="tx-note">Catatan (opsional)</Label>
          <div className="relative">
            <Textarea
              id="tx-note"
              disabled={isVoided}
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
            {showSug && !isVoided && noteMatches.length > 0 && (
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
        </div>

        {error && (
          <p className="rounded-md bg-expense-muted px-3 py-2 text-xs font-medium text-expense-foreground">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 pt-1">
          {initial && !isVoided && onVoid && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setVoidReason('')
                setVoidErr(null)
                setVoidOpen(true)
              }}
              disabled={saving || voiding}
              className="mr-auto text-expense-foreground hover:bg-expense-muted hover:text-expense-foreground"
            >
              <Ban className="h-4 w-4" />
              Batalkan
            </Button>
          )}
          {!isVoided && (
            <Button type="submit" disabled={saving || voiding} className="min-w-28">
              {saving && <Loader2 className="h-4 w-4 animate-spin" />}
              {initial ? 'Simpan' : 'Tambah Transaksi'}
            </Button>
          )}
        </div>
      </form>

      <Dialog open={voidOpen} onOpenChange={setVoidOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Batalkan transaksi ini?</DialogTitle>
            <DialogDescription>
              {linkedReceiptNumber
                ? `Transaksi ini berasal dari nota lunas ${linkedReceiptNumber}. Jika dibatalkan, status nota akan kembali Belum lunas.`
                : linkedPoNumber
                  ? `Transaksi ini berasal dari pembayaran ${linkedPoNumber}. Jika dibatalkan, ${linkedPoNumber} akan kembali siap dibayar.`
                  : 'Riwayat tetap tersimpan sebagai arsip batal dan tidak ikut total maupun saldo.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmVoid} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="void-tx-reason">Alasan pembatalan</Label>
              <Textarea
                id="void-tx-reason"
                rows={2}
                value={voidReason}
                onChange={(e) => {
                  setVoidReason(e.target.value)
                  if (voidErr) setVoidErr(null)
                }}
                placeholder="mis. Salah nominal / duplikat input"
              />
              {voidErr && (
                <p className="text-xs font-medium text-expense-foreground">
                  {voidErr}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setVoidOpen(false)}
                disabled={voiding}
              >
                Tutup
              </Button>
              <Button type="submit" variant="destructive" disabled={voiding}>
                {voiding && <Loader2 className="h-4 w-4 animate-spin" />}
                Batalkan transaksi
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
