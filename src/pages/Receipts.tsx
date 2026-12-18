import { useMemo, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { Ban, CheckCircle2, Loader2, Plus, Printer, X } from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import {
  fmtIn,
  formatDateShortID,
  formatIDR,
  formatNominalDraft,
  parseNominalInput,
  shiftDateISO,
  todayISO,
} from '@/utils/format'
import {
  calculateCashChange,
  calculateReceiptTotals,
  nextDemoReceiptNumber,
  parseQtyInput,
} from '@/utils/receipt'
import { checkReceiptStock } from '@/utils/stock'
import type {
  DocType,
  PaymentMethod,
  Receipt,
  ReceiptItemInput,
  ReceiptStatus,
} from '@/types'
import { ReceiptPaper } from '@/components/ReceiptPaper'
import { ReceiptsSkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn, FadeItem, FadeStagger } from '@/components/FadeUp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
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

type DocFilter = 'all' | DocType

/** Nilai pilihan untuk baris yang diketik bebas (Select tidak menerima nilai kosong). */
const FREE_TEXT = 'free'

interface DraftReceiptItem {
  itemId: string | null
  name: string
  unit: string
  qtyRaw: string
  priceRaw: string
}

function defaultDraftItem(doc: DocType): DraftReceiptItem {
  return {
    itemId: null,
    name: '',
    unit: doc === 'invoice' ? 'unit' : 'pcs',
    qtyRaw: '1',
    priceRaw: '',
  }
}

export default function ReceiptsPage() {
  const {
    activeWorkspace,
    receipts,
    receiptStockItems,
    receiptStockNotice,
    receiptsLoading,
    receiptsError,
    reloadReceipts,
    createReceipt,
    markReceiptPaid,
    voidReceipt,
  } = useFinanceData()

  const [filter, setFilter] = useState<DocFilter>('all')

  // Dialog Buat Nota
  const [createOpen, setCreateOpen] = useState(false)
  const [mobPreviewOpen, setMobPreviewOpen] = useState(false)
  const [docType, setDocType] = useState<DocType>(
    activeWorkspace?.default_doc_type ?? 'invoice',
  )
  const [status, setStatus] = useState<ReceiptStatus>('paid')
  const [date, setDate] = useState(todayISO())
  const [dueDate, setDueDate] = useState(shiftDateISO(todayISO(), 14))
  const [customerName, setCustomerName] = useState('')
  const [customerAddr, setCustomerAddr] = useState('')
  const [customerTax, setCustomerTax] = useState('')
  const [taxRate, setTaxRate] = useState(activeWorkspace?.is_pkp ? '11' : '0')
  const [discRaw, setDiscRaw] = useState('0')
  const [paymentMethod, setPaymentMethod] = useState<PaymentMethod>('transfer')
  const [cashReceivedRaw, setCashReceivedRaw] = useState('')
  const [items, setItems] = useState<DraftReceiptItem[]>(() => [
    defaultDraftItem(activeWorkspace?.default_doc_type ?? 'invoice'),
  ])
  const [formErr, setFormErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  // Dialog Pratinjau Nota
  const [viewingId, setViewingId] = useState<string | null>(null)
  const viewing = useMemo(
    () => receipts.find((r) => r.id === viewingId) ?? null,
    [receipts, viewingId],
  )
  const [markingPaid, setMarkingPaid] = useState(false)

  // Dialog Pembatalan Nota (wajib alasan)
  const [voidTarget, setVoidTarget] = useState<Receipt | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidErr, setVoidErr] = useState<string | null>(null)
  const [voiding, setVoiding] = useState(false)

  const isPkp = Boolean(activeWorkspace?.is_pkp)

  const totalOf = (r: Receipt) =>
    calculateReceiptTotals(r.items, r.discount, r.tax_rate, r.doc_type).total

  const activeReceipts = useMemo(
    () => receipts.filter((r) => !r.voided_at),
    [receipts],
  )
  const paidTotal = useMemo(
    () =>
      activeReceipts
        .filter((r) => r.status === 'paid')
        .reduce((s, r) => s + totalOf(r), 0),
    [activeReceipts],
  )
  const unpaidTotal = useMemo(
    () =>
      activeReceipts
        .filter((r) => r.status === 'unpaid')
        .reduce((s, r) => s + totalOf(r), 0),
    [activeReceipts],
  )

  const filtered = useMemo(
    () =>
      receipts.filter((r) => (filter === 'all' ? true : r.doc_type === filter)),
    [receipts, filter],
  )

  const previewNumber = useMemo(
    () =>
      nextDemoReceiptNumber(
        receipts.map((r) => r.number),
        date,
        docType,
      ),
    [receipts, date, docType],
  )

  const parsedDisc = parseNominalInput(discRaw || '0', true)
  const liveDiscount = parsedDisc.valid ? parsedDisc.value : 0

  const liveItems: ReceiptItemInput[] = useMemo(
    () =>
      items.map((it) => {
        const q = parseQtyInput(it.qtyRaw)
        const p = parseNominalInput(it.priceRaw || '0', true)
        return {
          name: it.name,
          unit: it.unit,
          item_id: it.itemId,
          qty: q.valid ? q.value : 0,
          unit_price: p.valid ? p.value : 0,
        }
      }),
    [items],
  )

  const stockChoices = useMemo(
    () => receiptStockItems.filter((i) => !i.archived_at),
    [receiptStockItems],
  )
  // Stok sudah terpotong begitu tersimpan; jangan dibandingkan lagi dengan baris form ini
  const liveStockErr =
    createOpen && !saving ? checkReceiptStock(liveItems, receiptStockItems) : null

  const liveTaxRate = docType === 'invoice' && isPkp ? Number(taxRate) || 0 : 0
  const liveTotals = useMemo(
    () => calculateReceiptTotals(liveItems, liveDiscount, liveTaxRate, docType),
    [liveItems, liveDiscount, liveTaxRate, docType],
  )
  const parsedCash =
    paymentMethod === 'cash' && cashReceivedRaw.trim() !== ''
      ? parseNominalInput(cashReceivedRaw, true)
      : null
  const liveCashReceived =
    paymentMethod === 'cash' && parsedCash && parsedCash.valid
      ? parsedCash.value
      : null
  const liveCashInfo = calculateCashChange(liveTotals.total, liveCashReceived)

  function openCreateDialog() {
    const today = todayISO()
    const nextDoc = activeWorkspace?.default_doc_type ?? 'invoice'
    setDocType(nextDoc)
    setStatus('paid')
    setDate(today)
    setDueDate(shiftDateISO(today, 14))
    setCustomerName('')
    setCustomerAddr('')
    setCustomerTax('')
    setTaxRate(isPkp ? '11' : '0')
    setDiscRaw('0')
    setPaymentMethod('transfer')
    setCashReceivedRaw('')
    setItems([defaultDraftItem(nextDoc)])
    setFormErr(null)
    setMobPreviewOpen(false)
    setCreateOpen(true)
    void reloadReceipts() // stok di pilihan Barang bisa berubah dari halaman lain
  }

  function updateItem(idx: number, patch: Partial<DraftReceiptItem>) {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, ...patch } : it)),
    )
    if (formErr) setFormErr(null)
  }

  function pickStockItem(idx: number, value: string) {
    const picked = stockChoices.find((i) => i.id === value)
    updateItem(
      idx,
      picked
        ? { itemId: picked.id, name: picked.name, unit: picked.unit }
        : { itemId: null },
    )
  }

  function addItemRow() {
    setItems((prev) => [...prev, defaultDraftItem(docType)])
    if (formErr) setFormErr(null)
  }

  function removeItemRow(idx: number) {
    setItems((prev) => (prev.length > 1 ? prev.filter((_, i) => i !== idx) : prev))
    if (formErr) setFormErr(null)
  }

  async function handleSaveReceipt(e: FormEvent) {
    e.preventDefault()
    setFormErr(null)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date.trim())) {
      setFormErr('Tanggal nota wajib diisi.')
      return
    }
    if (!parsedDisc.valid) {
      setFormErr(parsedDisc.error ?? 'Diskon tidak valid.')
      return
    }
    if (items.length === 0) {
      setFormErr('Minimal harus ada 1 item pada nota.')
      return
    }

    const cleanItems: ReceiptItemInput[] = []
    for (let i = 0; i < items.length; i += 1) {
      const it = items[i]
      const rowLabel = `Item #${i + 1}`
      const name = it.name.trim()
      if (!name) {
        setFormErr(`${rowLabel}: Nama item wajib diisi.`)
        return
      }
      const parsedQty = parseQtyInput(it.qtyRaw)
      if (!parsedQty.valid) {
        setFormErr(`${rowLabel}: ${parsedQty.error ?? 'Qty tidak valid.'}`)
        return
      }
      const parsedPrice = parseNominalInput(it.priceRaw, false)
      if (!parsedPrice.valid) {
        setFormErr(
          `${rowLabel}: ${parsedPrice.error ?? 'Harga item harus lebih dari 0.'}`,
        )
        return
      }
      cleanItems.push({
        name,
        unit: it.unit.trim() || (docType === 'invoice' ? 'unit' : 'pcs'),
        qty: parsedQty.value,
        unit_price: parsedPrice.value,
        item_id: it.itemId,
      })
    }
    const stockErr = checkReceiptStock(cleanItems, receiptStockItems)
    if (stockErr) {
      setFormErr(stockErr)
      return
    }

    const appliedTaxRate =
      docType === 'invoice' && isPkp ? Number(taxRate) || 0 : 0
    const totals = calculateReceiptTotals(
      cleanItems,
      parsedDisc.value,
      appliedTaxRate,
      docType,
    )
    if (parsedDisc.value > totals.subtotal) {
      setFormErr('Diskon tidak boleh melebihi subtotal.')
      return
    }
    if (totals.total <= 0) {
      setFormErr('Total nota harus lebih dari Rp0.')
      return
    }

    let cashReceived: number | null = null
    if (paymentMethod === 'cash' && cashReceivedRaw.trim() !== '') {
      const parsed = parseNominalInput(cashReceivedRaw, true)
      if (!parsed.valid) {
        setFormErr(`Uang diterima: ${parsed.error ?? 'Nominal tidak valid.'}`)
        return
      }
      if (status === 'paid' && parsed.value < totals.total) {
        setFormErr('Uang diterima kurang dari total nota.')
        return
      }
      cashReceived = parsed.value
    }

    setSaving(true)
    const cleanDate = date.trim()
    const cleanDue = dueDate.trim() || null
    const { error, warning } = await createReceipt({
      doc_type: docType,
      date: cleanDate,
      customer_name: customerName.trim() || 'Pelanggan Umum',
      payment_method: paymentMethod,
      status,
      discount: parsedDisc.value,
      tax_rate: appliedTaxRate,
      due_date: docType === 'invoice' ? cleanDue : null,
      customer_address: docType === 'invoice' ? customerAddr.trim() || null : null,
      customer_tax_id: docType === 'invoice' ? customerTax.trim() || null : null,
      cash_received: cashReceived,
      items: cleanItems,
    })
    setSaving(false)
    if (error) {
      setFormErr(error)
      return
    }
    setCreateOpen(false)
    if (warning) {
      toast.warning(warning)
    } else {
      toast.success(
        status === 'paid'
          ? 'Nota tersimpan dan pemasukan tercatat.'
          : 'Nota belum lunas tersimpan.',
      )
    }
  }

  async function handleMarkPaid(r: Receipt) {
    setMarkingPaid(true)
    const err = await markReceiptPaid(r.id)
    setMarkingPaid(false)
    if (err) {
      toast.error(err)
      return
    }
    toast.success(`${r.number} ditandai lunas dan tercatat sebagai pemasukan.`)
  }

  async function handleConfirmVoid(e: FormEvent) {
    e.preventDefault()
    if (!voidTarget) return
    const clean = voidReason.trim()
    if (!clean) {
      setVoidErr('Alasan pembatalan wajib diisi.')
      return
    }
    setVoiding(true)
    const err = await voidReceipt(voidTarget.id, clean)
    setVoiding(false)
    if (err) {
      setVoidErr(err)
      return
    }
    const num = voidTarget.number
    const hadTx = Boolean(voidTarget.transaction_id)
    const stockBack = voidTarget.items.some((it) => it.item_id)
      ? ' Stok barangnya sudah kembali.'
      : ''
    setVoidTarget(null)
    toast.success(
      hadTx
        ? `${num} dibatalkan beserta transaksi pemasukannya.${stockBack}`
        : `${num} dibatalkan.${stockBack}`,
    )
  }

  if (receiptsLoading) return <ReceiptsSkeleton />
  if (receiptsError) {
    return (
      <ErrorState
        message={receiptsError}
        onRetry={() => void reloadReceipts()}
      />
    )
  }

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
        <h1 className="hidden text-[22px] font-bold md:block">
          Nota &amp; Invoice
        </h1>
        <div className="flex flex-wrap items-center justify-between gap-2 md:justify-end">
          <Tabs
            value={filter}
            onValueChange={(v) => setFilter(v as DocFilter)}
          >
            <TabsList>
              <TabsTrigger value="all">Semua</TabsTrigger>
              <TabsTrigger value="receipt">Struk</TabsTrigger>
              <TabsTrigger value="invoice">Invoice A4</TabsTrigger>
            </TabsList>
          </Tabs>
          <Button type="button" onClick={openCreateDialog}>
            <Plus className="h-4 w-4" />
            Buat nota
          </Button>
        </div>
      </FadeIn>

      {/* KPI mobile */}
      <Card className="p-4 md:hidden">
        <div className="grid grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)] gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Dokumen</p>
            <p className="text-sm font-bold leading-snug tabular-nums">
              {activeReceipts.length}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Lunas</p>
            <p className="break-words text-xs font-bold leading-snug tabular-nums text-income-foreground">
              {fmtIn(paidTotal)}
            </p>
          </div>
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">Piutang</p>
            <p className="break-words text-xs font-bold leading-snug tabular-nums text-warning">
              {formatIDR(unpaidTotal)}
            </p>
          </div>
        </div>
      </Card>

      {/* KPI desktop */}
      <FadeStagger className="hidden gap-3 md:grid md:grid-cols-3">
        <FadeItem index={0}>
          <Card className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Dokumen aktif
            </p>
            <p className="mt-2 text-[22px] font-bold leading-tight tabular-nums">
              {activeReceipts.length}
            </p>
          </Card>
        </FadeItem>
        <FadeItem index={1}>
          <Card className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Sudah lunas
            </p>
            <p className="mt-2 text-[22px] font-bold leading-tight tabular-nums text-income-foreground">
              {fmtIn(paidTotal)}
            </p>
          </Card>
        </FadeItem>
        <FadeItem index={2}>
          <Card className="p-4">
            <p className="text-xs font-medium text-muted-foreground">
              Belum lunas
            </p>
            <p className="mt-2 text-[22px] font-bold leading-tight tabular-nums text-warning">
              {formatIDR(unpaidTotal)}
            </p>
          </Card>
        </FadeItem>
      </FadeStagger>

      <FadeIn>
        <Card className="overflow-hidden">
          <CardHeader className="border-b border-border py-3.5">
            <CardTitle className="text-base font-semibold">Daftar nota</CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {filtered.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                <p className="text-sm font-semibold">Belum ada nota atau invoice</p>
                <p className="text-xs text-muted-foreground">
                  Klik &ldquo;Buat nota&rdquo; untuk membuat struk atau invoice
                  pertama.
                </p>
              </div>
            ) : (
              <>
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Nomor</TableHead>
                        <TableHead>Jenis</TableHead>
                        <TableHead>Tanggal</TableHead>
                        <TableHead>Pelanggan</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead className="text-right">Total</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filtered.map((r) => {
                        const voided = Boolean(r.voided_at)
                        return (
                          <TableRow
                            key={r.id}
                            onClick={() => setViewingId(r.id)}
                            className={`cursor-pointer ${voided ? 'opacity-60' : ''}`}
                          >
                            <TableCell className="font-semibold">
                              {r.number}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline">
                                {r.doc_type === 'invoice'
                                  ? 'Invoice A4'
                                  : 'Struk'}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {formatDateShortID(r.date)}
                            </TableCell>
                            <TableCell>
                              {r.customer_name || 'Umum'}
                            </TableCell>
                            <TableCell>
                              <Badge
                                variant="outline"
                                className={
                                  voided
                                    ? 'border-transparent bg-muted text-muted-foreground'
                                    : r.status === 'paid'
                                      ? 'border-transparent bg-income-muted text-income-foreground'
                                      : 'border-transparent bg-expense-muted text-expense-foreground'
                                }
                              >
                                {voided
                                  ? 'Dibatalkan'
                                  : r.status === 'paid'
                                    ? 'Lunas'
                                    : 'Belum lunas'}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-right font-semibold tabular-nums">
                              {formatIDR(totalOf(r))}
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                </div>

                <div className="divide-y divide-border md:hidden">
                  {filtered.map((r) => {
                    const voided = Boolean(r.voided_at)
                    return (
                      <Button
                        key={r.id}
                        type="button"
                        variant="ghost"
                        onClick={() => setViewingId(r.id)}
                        className={`h-auto w-full flex-col items-stretch gap-1.5 rounded-none p-3.5 text-left font-normal ${
                          voided ? 'opacity-60' : ''
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{r.number}</span>
                          <span className="font-bold tabular-nums">
                            {formatIDR(totalOf(r))}
                          </span>
                        </div>
                        <p className="truncate text-xs text-foreground">
                          {r.customer_name || 'Umum'}
                        </p>
                        <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                          <span>
                            {r.doc_type === 'invoice' ? 'Invoice A4' : 'Struk'} ·{' '}
                            {formatDateShortID(r.date)}
                          </span>
                          <Badge
                            variant="outline"
                            className={
                              voided
                                ? 'border-transparent bg-muted text-muted-foreground'
                                : r.status === 'paid'
                                  ? 'border-transparent bg-income-muted text-income-foreground'
                                  : 'border-transparent bg-expense-muted text-expense-foreground'
                            }
                          >
                            {voided
                              ? 'Dibatalkan'
                              : r.status === 'paid'
                                ? 'Lunas'
                                : 'Belum lunas'}
                          </Badge>
                        </div>
                      </Button>
                    )
                  })}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </FadeIn>

      {/* Dialog Buat Nota (2 kolom berdampingan di desktop, toggle pratinjau di mobile) */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
          <DialogHeader className="flex-row items-center justify-between gap-2 space-y-0 pr-8">
            <div>
              <DialogTitle>Buat nota</DialogTitle>
              <DialogDescription>Nomor: {previewNumber}</DialogDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setMobPreviewOpen((v) => !v)}
              className="lg:hidden"
            >
              {mobPreviewOpen ? 'Tutup pratinjau' : 'Pratinjau'}
            </Button>
          </DialogHeader>

          <form
            onSubmit={handleSaveReceipt}
            className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]"
          >
            <div className="space-y-3">
              <Tabs
                value={docType}
                onValueChange={(v) => setDocType(v as DocType)}
              >
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="receipt">Struk Thermal</TabsTrigger>
                  <TabsTrigger value="invoice">Invoice A4</TabsTrigger>
                </TabsList>
              </Tabs>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="rec-cust">Pelanggan</Label>
                  <Input
                    id="rec-cust"
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    placeholder="Pelanggan umum"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rec-date">Tanggal</Label>
                  <Input
                    id="rec-date"
                    type="date"
                    required
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </div>
              </div>

              {docType === 'invoice' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="rec-addr">Alamat klien</Label>
                    <Input
                      id="rec-addr"
                      value={customerAddr}
                      onChange={(e) => setCustomerAddr(e.target.value)}
                      placeholder="Alamat"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="rec-tax-id">NPWP klien</Label>
                    <Input
                      id="rec-tax-id"
                      value={customerTax}
                      onChange={(e) => setCustomerTax(e.target.value)}
                      placeholder="Opsional"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="rec-due">Jatuh tempo</Label>
                    <Input
                      id="rec-due"
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                    />
                  </div>
                  {isPkp && (
                    <div className="space-y-1.5">
                      <Label htmlFor="rec-ppn">PPN (%)</Label>
                      <Input
                        id="rec-ppn"
                        type="number"
                        min={0}
                        max={30}
                        value={taxRate}
                        onChange={(e) => setTaxRate(e.target.value)}
                      />
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <Label>Item</Label>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={addItemRow}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah item
                  </Button>
                </div>

                <div className="space-y-2.5">
                  {items.map((it, idx) => {
                    const liveRow = liveItems[idx]
                    const rowSubtotal = Math.round(
                      (Number(liveRow?.qty) || 0) *
                        (Number(liveRow?.unit_price) || 0),
                    )
                    return (
                      <div
                        key={idx}
                        className="space-y-2 rounded-lg border border-border p-2.5"
                      >
                        {stockChoices.length > 0 && (
                          <Select
                            value={it.itemId ?? FREE_TEXT}
                            onValueChange={(v) => pickStockItem(idx, v)}
                          >
                            <SelectTrigger aria-label={`Barang untuk item ${idx + 1}`}>
                              <SelectValue />
                            </SelectTrigger>
                            <SelectContent>
                              <SelectItem value={FREE_TEXT}>
                                Ketik bebas (jasa, tidak memotong stok)
                              </SelectItem>
                              {stockChoices.map((s) => (
                                <SelectItem key={s.id} value={s.id}>
                                  {s.name} (stok: {s.stock} {s.unit})
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        )}
                        <div className="flex items-center gap-2">
                          <Input
                            value={it.name}
                            onChange={(e) =>
                              updateItem(idx, { name: e.target.value })
                            }
                            placeholder="Nama item / jasa"
                            aria-label={`Nama item ${idx + 1}`}
                          />
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            disabled={items.length <= 1}
                            onClick={() => removeItemRow(idx)}
                            aria-label={`Hapus item ${idx + 1}`}
                          >
                            <X className="h-4 w-4" />
                          </Button>
                        </div>
                        <div className="grid grid-cols-3 gap-2 sm:grid-cols-[72px_84px_minmax(0,1fr)]">
                          <div className="space-y-1">
                            <Label
                              htmlFor={`rec-item-qty-${idx}`}
                              className="text-[11px] text-muted-foreground"
                            >
                              Qty
                            </Label>
                            <Input
                              id={`rec-item-qty-${idx}`}
                              type="text"
                              inputMode="decimal"
                              value={it.qtyRaw}
                              onChange={(e) =>
                                updateItem(idx, { qtyRaw: e.target.value })
                              }
                              placeholder="1"
                              className="tabular-nums"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label
                              htmlFor={`rec-item-unit-${idx}`}
                              className="text-[11px] text-muted-foreground"
                            >
                              Satuan
                            </Label>
                            <Input
                              id={`rec-item-unit-${idx}`}
                              value={it.unit}
                              disabled={Boolean(it.itemId)}
                              onChange={(e) =>
                                updateItem(idx, { unit: e.target.value })
                              }
                              placeholder="unit"
                            />
                          </div>
                          <div className="space-y-1">
                            <Label
                              htmlFor={`rec-item-price-${idx}`}
                              className="text-[11px] text-muted-foreground"
                            >
                              Harga (Rp)
                            </Label>
                            <Input
                              id={`rec-item-price-${idx}`}
                              type="text"
                              inputMode="decimal"
                              value={it.priceRaw}
                              onChange={(e) =>
                                updateItem(idx, {
                                  priceRaw: formatNominalDraft(e.target.value),
                                })
                              }
                              placeholder="0"
                              className="tabular-nums"
                            />
                          </div>
                        </div>
                        <div className="flex items-center justify-between text-xs text-muted-foreground">
                          <span>Total baris</span>
                          <span className="font-semibold tabular-nums text-foreground">
                            {formatIDR(rowSubtotal)}
                          </span>
                        </div>
                      </div>
                    )
                  })}
                </div>
                {liveStockErr && (
                  <p className="text-xs font-medium text-expense-foreground">
                    {liveStockErr}
                  </p>
                )}
                {receiptStockNotice && (
                  <p className="text-xs text-muted-foreground">{receiptStockNotice}</p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="rec-disc">Diskon (Rp)</Label>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
                      Rp
                    </span>
                    <Input
                      id="rec-disc"
                      type="text"
                      inputMode="decimal"
                      value={discRaw}
                      onChange={(e) =>
                        setDiscRaw(formatNominalDraft(e.target.value))
                      }
                      className="pl-9 tabular-nums"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="rec-method">Metode bayar</Label>
                  <Select
                    value={paymentMethod}
                    onValueChange={(v) => {
                      const next = v as PaymentMethod
                      setPaymentMethod(next)
                      if (next !== 'cash') setCashReceivedRaw('')
                      if (formErr) setFormErr(null)
                    }}
                  >
                    <SelectTrigger id="rec-method">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="transfer">Transfer</SelectItem>
                      <SelectItem value="cash">Tunai</SelectItem>
                      <SelectItem value="qris">QRIS</SelectItem>
                      <SelectItem value="other">Lainnya</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              {paymentMethod === 'cash' && (
                <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3">
                  <div className="flex items-center justify-between gap-2">
                    <Label htmlFor="rec-cash-received">Uang diterima (Rp)</Label>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      Total: {formatIDR(liveTotals.total)}
                    </span>
                  </div>
                  <div className="relative">
                    <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
                      Rp
                    </span>
                    <Input
                      id="rec-cash-received"
                      type="text"
                      inputMode="decimal"
                      value={cashReceivedRaw}
                      onChange={(e) => {
                        setCashReceivedRaw(formatNominalDraft(e.target.value))
                        if (formErr) setFormErr(null)
                      }}
                      placeholder="Kosong = uang pas"
                      className="bg-background pl-9 tabular-nums"
                    />
                  </div>
                  {parsedCash && !parsedCash.valid ? (
                    <p className="text-xs font-medium text-expense-foreground">
                      {parsedCash.error}
                    </p>
                  ) : liveCashInfo.cashReceived != null ? (
                    <div className="flex items-center justify-between text-xs tabular-nums">
                      <span className="text-muted-foreground">
                        {liveCashInfo.isShort ? 'Kurang' : 'Kembalian'}
                      </span>
                      <span
                        className={
                          liveCashInfo.isShort
                            ? 'font-semibold text-expense-foreground'
                            : liveCashInfo.change > 0
                              ? 'font-semibold text-income-foreground'
                              : 'font-medium text-muted-foreground'
                        }
                      >
                        {liveCashInfo.isShort
                          ? formatIDR(liveCashInfo.shortage)
                          : liveCashInfo.change > 0
                            ? formatIDR(liveCashInfo.change)
                            : 'Uang pas'}
                      </span>
                    </div>
                  ) : (
                    <p className="text-[11px] text-muted-foreground">
                      Kosongkan bila uang pas.
                    </p>
                  )}
                </div>
              )}

              <Tabs
                value={status}
                onValueChange={(v) => setStatus(v as ReceiptStatus)}
              >
                <TabsList className="grid w-full grid-cols-2">
                  <TabsTrigger value="paid">Lunas</TabsTrigger>
                  <TabsTrigger value="unpaid">Belum lunas</TabsTrigger>
                </TabsList>
              </Tabs>

              {formErr && (
                <p className="rounded-md bg-expense-muted px-3 py-2 text-xs font-medium text-expense-foreground">
                  {formErr}
                </p>
              )}
            </div>

            <div
              className={`rounded-lg border border-border bg-muted/40 p-3 ${
                mobPreviewOpen ? 'block' : 'hidden lg:block'
              }`}
            >
              <ReceiptPaper
                profile={activeWorkspace}
                receipt={{
                  number: previewNumber,
                  doc_type: docType,
                  date,
                  due_date: docType === 'invoice' ? dueDate.trim() || null : null,
                  customer_name: customerName.trim() || 'Pelanggan Umum',
                  customer_address: customerAddr,
                  customer_tax_id: customerTax,
                  payment_method: paymentMethod,
                  status,
                  discount: liveDiscount,
                  tax_rate: liveTaxRate,
                  cash_received: liveCashReceived,
                  items: liveItems,
                }}
              />
            </div>

            <DialogFooter className="lg:col-span-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => setCreateOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit" disabled={saving}>
                {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                Simpan nota
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog Pratinjau & Aksi Nota */}
      <Dialog
        open={Boolean(viewing)}
        onOpenChange={(v) => {
          if (!v) setViewingId(null)
        }}
      >
        <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
          {viewing && (
            <>
              <DialogHeader>
                <DialogTitle>{viewing.number}</DialogTitle>
                <DialogDescription>
                  {viewing.customer_name || 'Umum'} ·{' '}
                  {formatDateShortID(viewing.date)}
                  {viewing.void_reason
                    ? ` · Alasan batal: ${viewing.void_reason}`
                    : ''}
                </DialogDescription>
              </DialogHeader>

              <div className="rounded-lg border border-border bg-muted/40 p-3">
                <ReceiptPaper profile={activeWorkspace} receipt={viewing} />
              </div>

              <DialogFooter className="flex-wrap gap-2 sm:justify-between">
                <div className="flex flex-wrap gap-2">
                  {!viewing.voided_at && viewing.status === 'unpaid' && (
                    <Button
                      type="button"
                      disabled={markingPaid}
                      onClick={() => void handleMarkPaid(viewing)}
                    >
                      {markingPaid ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      Tandai lunas
                    </Button>
                  )}
                  {!viewing.voided_at && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-expense-foreground hover:bg-expense-muted"
                      onClick={() => {
                        setVoidReason('')
                        setVoidErr(null)
                        setVoidTarget(viewing)
                      }}
                    >
                      <Ban className="h-4 w-4" />
                      Batalkan
                    </Button>
                  )}
                </div>

                <div className="flex gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => window.print()}
                  >
                    <Printer className="h-4 w-4" />
                    Cetak
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setViewingId(null)}
                  >
                    Tutup
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Pembatalan Nota */}
      <Dialog
        open={Boolean(voidTarget)}
        onOpenChange={(v) => {
          if (!v) setVoidTarget(null)
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Batalkan {voidTarget?.number}?</DialogTitle>
            <DialogDescription>
              {voidTarget?.transaction_id
                ? 'Nota ini sudah lunas. Membatalkan nota juga otomatis membatalkan transaksi pemasukan pasangannya.'
                : 'Nota akan ditandai dibatalkan dan riwayatnya tetap tersimpan.'}
              {voidTarget?.items.some((it) => it.item_id) &&
                ' Barangnya kembali ke stok.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmVoid} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="void-rec-reason">Alasan pembatalan</Label>
              <Textarea
                id="void-rec-reason"
                rows={2}
                value={voidReason}
                onChange={(e) => {
                  setVoidReason(e.target.value)
                  if (voidErr) setVoidErr(null)
                }}
                placeholder="mis. Pesanan dibatalkan pelanggan"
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
                onClick={() => setVoidTarget(null)}
                disabled={voiding}
              >
                Tutup
              </Button>
              <Button type="submit" variant="destructive" disabled={voiding}>
                {voiding && <Loader2 className="h-4 w-4 animate-spin" />}
                Batalkan nota
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Portal cetak di luar DialogContent agar kertas struk / A4 tercetak utuh tanpa terpotong transform/overflow */}
      {viewing &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="print-only-sheet" aria-hidden="true">
            <ReceiptPaper profile={activeWorkspace} receipt={viewing} />
          </div>,
          document.body,
        )}
    </div>
  )
}
