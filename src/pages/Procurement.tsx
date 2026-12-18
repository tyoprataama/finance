import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { useSearchParams } from 'react-router-dom'
import {
  AlertTriangle,
  Ban,
  CheckCircle2,
  Loader2,
  Plus,
  Printer,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { useProcurement, useReorderPlans } from '@/hooks/useProcurement'
import type {
  PaymentMethod,
  ProcurementStage,
  PurchaseOrder,
  PurchaseRequest,
  QuoteDraftRow,
  VendorInvoice,
  VendorPayment,
} from '@/types'
import {
  fmtNet,
  formatDateShortID,
  formatIDR,
  shiftDateISO,
  todayISO,
} from '@/utils/format'
import { formatPaymentMethod, parseQtyInput } from '@/utils/receipt'
import {
  buildQuoteComparisonRows,
  buildStageRows,
  calcFxDiff,
  calcOrderTotal,
  calcPaymentAmount,
  canClosePoShort,
  canRecordVendorInvoice,
  countTabNeedsAction,
  evaluateQuoteRow,
  evaluateVendorInvoiceMatch,
  getMinQuoteTotal,
  getOriginalTotal,
  getPoReceivedQty,
  getProcurementCase,
  hasChosenQuoteChanged,
  isSamePersonName,
  needsAction,
  nextPoNumber,
  parseNonNegativeQtyInput,
  findDuplicateVendorInvoice,
  formatVendorPlace,
  validateGrnInput,
  validateQuoteSelection,
  type OriginalAmount,
  type StageActionKind,
  type StageStatus,
} from '@/utils/procurement'
import { getSuggestedReorderQty } from '@/utils/stock'
import {
  buildPriceFields,
  currencyLabel,
  currencyOf,
  fmtNetMoney,
  formatFxDiff,
  formatMoney,
  formatRate,
  isForeign,
  moneyDraft,
  moneyToInput,
  originalPrice,
  parseMoneyInput,
  parseRateInput,
  rateDraft,
  rateToInput,
  roundMoney,
} from '@/utils/currency'
import {
  ApprovalSheetPaper,
  PaymentPaper,
  PurchaseOrderPaper,
} from '@/components/ProcurementPaper'
import { ProcurementSkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn, FadeTab } from '@/components/FadeUp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group'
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

type ProcFilter = 'action' | 'all'

interface BannerNext {
  targetTab: ProcurementStage
  message: string
  label: string
}

interface RfqRow extends QuoteDraftRow {
  priceRaw: string
  shipRaw: string
  rateRaw: string
}

interface RfqDraft {
  pr: PurchaseRequest
  rows: RfqRow[]
}

function rfqInputTexts(r: QuoteDraftRow): Pick<RfqRow, 'priceRaw' | 'shipRaw' | 'rateRaw'> {
  if (r.unit_price == null || r.unit_price <= 0) {
    return { priceRaw: '', shipRaw: '', rateRaw: '' }
  }
  const { currency, unitPrice, shipping } = originalPrice({
    ...r,
    unit_price: r.unit_price,
  })
  return {
    priceRaw: moneyToInput(unitPrice, currency),
    shipRaw: moneyToInput(shipping, currency),
    rateRaw: rateToInput(r.fx_rate),
  }
}

/** Hitung ulang angka baris penawaran dari teks isian. Harga asing baru berlaku setelah kursnya terisi. */
function applyRfqInput(r: RfqRow): RfqRow {
  const currency = currencyOf(r)
  const price = parseMoneyInput(r.priceRaw, currency)
  const ship = parseMoneyInput(r.shipRaw || '0', currency, true)
  const rate = isForeign(r) ? parseRateInput(r.rateRaw) : null
  const complete = price.valid && (!rate || rate.valid)
  const fields = complete
    ? buildPriceFields(currency, price.value, ship.valid ? ship.value : 0, rate?.value)
    : null
  return {
    ...r,
    unit_price: fields?.unit_price ?? null,
    shipping: fields?.shipping ?? 0,
    fx_rate: fields?.fx_rate ?? null,
    unit_price_fx: fields?.unit_price_fx ?? null,
    shipping_fx: fields?.shipping_fx ?? null,
    is_modified:
      r.orig_price !== null && price.valid && price.value !== r.orig_price,
    is_chosen: complete ? r.is_chosen : false,
  }
}

/** "USD 26,50 + ongkir USD 45,00 = USD 310,00" dalam mata uang PO. */
function invoiceBreakdown(po: PurchaseOrder, inv: VendorInvoice): string {
  const currency = currencyOf(po)
  const { unitPrice, shipping } = originalPrice({ ...inv, currency })
  const total = isForeign(po) ? (inv.total_fx ?? 0) : inv.total_amount
  const shipText = shipping > 0 ? ` + ongkir ${formatMoney(shipping, currency)}` : ''
  return `${formatMoney(unitPrice, currency)}${shipText} = ${formatMoney(total, currency)}`
}

/** Nilai mata uang asli, ditulis kecil di bawah angka rupiah. */
function OriginalNote({ amount }: { amount: OriginalAmount | null }) {
  if (!amount) return null
  return (
    <div className="text-[11px] font-normal text-muted-foreground">
      {formatMoney(amount.value, amount.currency)}
    </div>
  )
}

type ReasonActionKind =
  | 'pr'
  | 'po'
  | 'grn'
  | 'payment'
  | 'close-po'
  | 'inv-rev'
  | 'inv-allow'
  | 'approve-single-vendor'

interface ReasonModalState {
  kind: ReasonActionKind
  id: string
  title: string
  description: string
  submitLabel: string
  destructive: boolean
  placeholder: string
}

function statusBadgeClass(st: StageStatus): string {
  if (st === 'Selesai') {
    return 'border-transparent bg-income-muted text-income-foreground'
  }
  if (st === 'Bermasalah') {
    return 'border-transparent bg-expense-muted text-expense-foreground'
  }
  if (st === 'Menunggu') {
    return 'border-transparent bg-warning-muted text-warning'
  }
  return 'border-transparent bg-secondary text-secondary-foreground'
}

export default function ProcurementPage() {
  const [searchParams, setSearchParams] = useSearchParams()
  const {
    activeWorkspace,
    isBusiness,
    categories,
    reloadTransactions,
    receipts,
    receiptsLoading,
  } = useFinanceData()
  const {
    vendors,
    items,
    vendorPrices,
    prs,
    quotes,
    pos,
    grns,
    vendorInvoices,
    vendorPayments,
    stockMovements,
    execSchemaMissing,
    loading,
    error,
    reload,
    createPr,
    saveQuotes,
    decidePr,
    issuePo,
    voidPr,
    voidPo,
    createGrn,
    voidGrn,
    closePoShort,
    saveVendorInvoice,
    resolveVendorInvoice,
    payVendorInvoice,
    voidVendorPayment,
  } = useProcurement(activeWorkspace?.id, isBusiness)
  const reorderPlans = useReorderPlans({
    items,
    receipts,
    stockMovements,
    pos,
    grns,
    vendorPrices,
  })

  const [tab, setTab] = useState<ProcurementStage>(1)
  const [filter, setFilter] = useState<ProcFilter>('action')
  const [banner, setBanner] = useState<BannerNext | null>(null)

  // Modal Buat Permintaan (PR)
  const [prOpen, setPrOpen] = useState(false)
  const [prItemId, setPrItemId] = useState('')
  const [prQtyRaw, setPrQtyRaw] = useState('10')
  const [prDate, setPrDate] = useState(todayISO())
  const [prNeedDate, setPrNeedDate] = useState(shiftDateISO(todayISO(), 5))
  const [prRequester, setPrRequester] = useState('')
  const [prApprover, setPrApprover] = useState('')
  const [prNote, setPrNote] = useState('')
  const [prErr, setPrErr] = useState<string | null>(null)
  const [savingPr, setSavingPr] = useState(false)

  // Modal Bandingkan Penawaran (RFQ)
  const [rfqDraft, setRfqDraft] = useState<RfqDraft | null>(null)
  const [rfqReason, setRfqReason] = useState('')
  const [rfqErr, setRfqErr] = useState<string | null>(null)
  const [savingRfq, setSavingRfq] = useState(false)

  // Modal Terbitkan PO
  const [poTargetPrId, setPoTargetPrId] = useState<string | null>(null)
  const [poDate, setPoDate] = useState(todayISO())
  const [poEta, setPoEta] = useState(shiftDateISO(todayISO(), 3))
  const [poShipTo, setPoShipTo] = useState('')
  const [poReceiveTerms, setPoReceiveTerms] = useState(
    'Periksa fisik saat bongkar; kemasan rusak dikembalikan',
  )
  const [poErr, setPoErr] = useState<string | null>(null)
  const [issuingPo, setIssuingPo] = useState(false)

  // Modal Detail Pengadaan
  const [casePrId, setCasePrId] = useState<string | null>(null)
  const [decidingPr, setDecidingPr] = useState(false)

  // Modal Catat Penerimaan (GRN)
  const [grnPoId, setGrnPoId] = useState<string | null>(null)
  const [grnRecvRaw, setGrnRecvRaw] = useState('')
  const [grnRejRaw, setGrnRejRaw] = useState('0')
  const [grnDate, setGrnDate] = useState(todayISO())
  const [grnNote, setGrnNote] = useState('')
  const [grnErr, setGrnErr] = useState<string | null>(null)
  const [savingGrn, setSavingGrn] = useState(false)

  // Modal Catat Tagihan Vendor (kosong saat dibuka)
  const [vinvPoId, setVinvPoId] = useState<string | null>(null)
  const [vinvNo, setVinvNo] = useState('')
  const [vinvDate, setVinvDate] = useState(todayISO())
  const [vinvQtyRaw, setVinvQtyRaw] = useState('')
  const [vinvPriceRaw, setVinvPriceRaw] = useState('')
  const [vinvShipRaw, setVinvShipRaw] = useState('')
  const [vinvErr, setVinvErr] = useState<string | null>(null)
  const [savingVinv, setSavingVinv] = useState(false)

  // Modal Bayar Tagihan Vendor
  const [payPrId, setPayPrId] = useState<string | null>(null)
  const [payMethod, setPayMethod] = useState<PaymentMethod>('transfer')
  const [payDate, setPayDate] = useState(todayISO())
  const [payNote, setPayNote] = useState('')
  const [payRateRaw, setPayRateRaw] = useState('')
  const [payErr, setPayErr] = useState<string | null>(null)
  const [paying, setPaying] = useState(false)

  // Modal Alasan (Batalkan PR/PO/GRN/Pembayaran, Tutup Sisa, Minta Revisi, Setujui Selisih)
  const [reasonTarget, setReasonTarget] = useState<ReasonModalState | null>(
    null,
  )
  const [reasonText, setReasonText] = useState('')
  const [reasonErr, setReasonErr] = useState<string | null>(null)
  const [submittingReason, setSubmittingReason] = useState(false)

  // Modal Pratinjau Cetak (PO, Lembar Persetujuan, atau Bukti Pembayaran)
  const [printPreview, setPrintPreview] = useState<
    | { kind: 'po'; po: PurchaseOrder }
    | { kind: 'approval'; prId: string }
    | {
        kind: 'payment'
        po: PurchaseOrder
        invoice: VendorInvoice
        payment: VendorPayment
      }
    | null
  >(null)

  const activeItems = useMemo(
    () => items.filter((it) => !it.archived_at),
    [items],
  )

  const requesterSuggestions = useMemo(() => {
    const unique = new Set<string>()
    for (const pr of prs) {
      const name = pr.requester?.trim()
      if (name) unique.add(name)
    }
    return [...unique]
  }, [prs])

  const approverSuggestions = useMemo(() => {
    const unique = new Set<string>()
    for (const pr of prs) {
      const name = pr.approver?.trim()
      if (name) unique.add(name)
    }
    return [...unique]
  }, [prs])

  const stages = useMemo(
    () =>
      buildStageRows(
        prs,
        quotes,
        pos,
        items,
        grns,
        vendorInvoices,
        vendorPayments,
      ),
    [prs, quotes, pos, items, grns, vendorInvoices, vendorPayments],
  )

  const activeCase = useMemo(() => {
    if (!casePrId) return null
    const pr = prs.find((p) => p.id === casePrId)
    if (!pr) return null
    return getProcurementCase(
      pr,
      quotes,
      pos,
      grns,
      vendorInvoices,
      vendorPayments,
    )
  }, [casePrId, prs, quotes, pos, grns, vendorInvoices, vendorPayments])

  const poCase = useMemo(() => {
    if (!poTargetPrId) return null
    const pr = prs.find((p) => p.id === poTargetPrId)
    if (!pr) return null
    return getProcurementCase(
      pr,
      quotes,
      pos,
      grns,
      vendorInvoices,
      vendorPayments,
    )
  }, [poTargetPrId, prs, quotes, pos, grns, vendorInvoices, vendorPayments])

  const previewApprovalCase = useMemo(() => {
    if (printPreview?.kind !== 'approval') return null
    const pr = prs.find((p) => p.id === printPreview.prId)
    if (!pr) return null
    return getProcurementCase(
      pr,
      quotes,
      pos,
      grns,
      vendorInvoices,
      vendorPayments,
    )
  }, [printPreview, prs, quotes, pos, grns, vendorInvoices, vendorPayments])

  const grnContext = useMemo(() => {
    if (!grnPoId) return null
    const po = pos.find((p) => p.id === grnPoId)
    if (!po) return null
    const received = getPoReceivedQty(po.id, grns)
    const remaining = Math.max(
      0,
      Math.round((Number(po.qty_ordered) - received) * 100) / 100,
    )
    return { po, received, remaining }
  }, [grnPoId, pos, grns])

  const vinvContext = useMemo(() => {
    if (!vinvPoId) return null
    const po = pos.find((p) => p.id === vinvPoId)
    if (!po) return null
    const grnQty = getPoReceivedQty(po.id, grns)
    const qtyParsed = parseQtyInput(vinvQtyRaw)
    const currency = currencyOf(po)
    const priceParsed = parseMoneyInput(vinvPriceRaw, currency)
    const shipParsed = parseMoneyInput(vinvShipRaw || '0', currency, true)
    const billedTotal =
      qtyParsed.valid && priceParsed.valid && shipParsed.valid
        ? calcOrderTotal(
            qtyParsed.value,
            buildPriceFields(currency, priceParsed.value, shipParsed.value, po.fx_rate),
          ).total
        : null
    const expected = calcOrderTotal(grnQty, po)
    return {
      po,
      currency,
      grnQty,
      expected,
      billedTotal,
      diff:
        billedTotal !== null
          ? roundMoney(billedTotal - expected.total, currency)
          : null,
    }
  }, [vinvPoId, pos, grns, vinvQtyRaw, vinvPriceRaw, vinvShipRaw])

  const payContext = useMemo(() => {
    if (!payPrId) return null
    const pr = prs.find((p) => p.id === payPrId)
    if (!pr) return null
    const info = getProcurementCase(
      pr,
      quotes,
      pos,
      grns,
      vendorInvoices,
      vendorPayments,
    )
    if (!info.activePo || !info.vendorInvoice || !info.matchOk) return null
    const item = items.find((it) => it.id === info.activePo!.item_id) ?? null
    const linkedCat = item?.expense_category_id
      ? categories.find((c) => c.id === item.expense_category_id && !c.archived_at)
      : null
    const fallbackCat = categories.find(
      (c) => c.type === 'expense' && !c.archived_at,
    )
    return {
      info,
      po: info.activePo,
      inv: info.vendorInvoice,
      categoryName: linkedCat?.name ?? fallbackCat?.name ?? 'Pengeluaran',
    }
  }, [
    payPrId,
    prs,
    quotes,
    pos,
    grns,
    vendorInvoices,
    vendorPayments,
    items,
    categories,
  ])

  /** Rupiah yang akan keluar; null selama kurs vendor luar negeri belum diisi. */
  const payPreview = useMemo(() => {
    if (!payContext) return null
    const { po, inv } = payContext
    const rate = isForeign(po) ? parseRateInput(payRateRaw) : null
    if (rate && !rate.valid) return null
    const amount = calcPaymentAmount(po, inv, rate?.value)
    return { amount, fxDiff: calcFxDiff(po, inv, amount) }
  }, [payContext, payRateRaw])

  const rfqStats = useMemo(() => {
    if (!rfqDraft) {
      return {
        minTotal: null as number | null,
        chosenTotal: null as number | null,
        needsReason: false,
      }
    }
    const minTotal = getMinQuoteTotal(rfqDraft.pr.qty, rfqDraft.rows)
    const chosen = rfqDraft.rows.find((r) => r.is_chosen)
    const chosenTotal =
      chosen && chosen.unit_price && chosen.unit_price > 0
        ? calcOrderTotal(rfqDraft.pr.qty, { ...chosen, unit_price: chosen.unit_price })
            .totalIDR
        : null
    const needsReason =
      minTotal !== null && chosenTotal !== null && chosenTotal > minTotal
    return { minTotal, chosenTotal, needsReason }
  }, [rfqDraft])

  function openNewPr(prefillItemId?: string) {
    const today = todayISO()
    const targetId = typeof prefillItemId === 'string' ? prefillItemId : undefined
    const targetItem =
      (targetId ? activeItems.find((i) => i.id === targetId) : undefined) ??
      activeItems[0]
    setPrItemId(targetItem?.id ?? '')
    setPrQtyRaw(
      targetId && targetItem
        ? String(getSuggestedReorderQty(reorderPlans.get(targetItem.id)))
        : '10',
    )
    setPrDate(today)
    setPrNeedDate(shiftDateISO(today, 5))
    setPrRequester('')
    setPrApprover('')
    setPrNote('')
    setPrErr(null)
    setPrOpen(true)
  }

  useEffect(() => {
    const prefillId = searchParams.get('buat_pr')
    if (!prefillId || loading || receiptsLoading) return
    const target = activeItems.find((it) => it.id === prefillId)
    if (!target) return
    setTab(1)
    openNewPr(target.id)
    const nextParams = new URLSearchParams(searchParams)
    nextParams.delete('buat_pr')
    setSearchParams(nextParams, { replace: true })
  }, [searchParams, loading, receiptsLoading, activeItems])

  async function handleCreatePr(e: FormEvent) {
    e.preventDefault()
    setPrErr(null)
    if (!prItemId) {
      setPrErr('Pilih barang terlebih dahulu.')
      return
    }
    const parsedQty = parseQtyInput(prQtyRaw)
    if (!parsedQty.valid) {
      setPrErr(parsedQty.error ?? 'Jumlah permintaan tidak valid.')
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(prDate.trim())) {
      setPrErr('Tanggal permintaan wajib diisi.')
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(prNeedDate.trim())) {
      setPrErr('Tanggal butuh wajib diisi.')
      return
    }
    if (prNeedDate.trim() < prDate.trim()) {
      setPrErr('Tanggal butuh tidak boleh sebelum tanggal permintaan.')
      return
    }
    if (!prRequester.trim() || !prApprover.trim()) {
      setPrErr('Peminta dan penyetuju wajib diisi.')
      return
    }
    if (isSamePersonName(prRequester, prApprover)) {
      setPrErr('Peminta dan penyetuju tidak boleh orang yang sama.')
      return
    }

    setSavingPr(true)
    const res = await createPr({
      item_id: prItemId,
      qty: parsedQty.value,
      date: prDate.trim(),
      need_date: prNeedDate.trim(),
      requester: prRequester.trim(),
      approver: prApprover.trim(),
      note: prNote.trim() || null,
    })
    setSavingPr(false)
    if (res.error) {
      setPrErr(res.error)
      return
    }
    setPrOpen(false)
    setTab(1)
    setBanner({
      targetTab: 1,
      message: 'Permintaan tersimpan. Lanjut cari penawaran vendor.',
      label: 'Lihat di Tab 1',
    })
    toast.success('Permintaan pembelian dibuat.')
  }

  function openRfqForPr(prId: string) {
    const pr = prs.find((p) => p.id === prId)
    if (!pr || pr.voided_at) return
    if (pos.some((po) => po.pr_id === prId && !po.voided_at)) {
      toast.error('Penawaran terkunci karena PO sudah terbit.')
      return
    }
    const baseRows = buildQuoteComparisonRows(pr, vendors, vendorPrices, quotes)
    setRfqDraft({
      pr,
      rows: baseRows.map((r) => ({
        ...r,
        ...rfqInputTexts(r),
      })),
    })
    setRfqReason(pr.reason_non_cheapest ?? '')
    setRfqErr(null)
  }

  function updateRfqRow(
    idx: number,
    input: Partial<Pick<RfqRow, 'priceRaw' | 'shipRaw' | 'rateRaw'>>,
  ) {
    if (!rfqDraft) return
    setRfqDraft({
      ...rfqDraft,
      rows: rfqDraft.rows.map((r, i) =>
        i === idx ? applyRfqInput({ ...r, ...input }) : r,
      ),
    })
    if (rfqErr) setRfqErr(null)
  }

  function pickRfqVendor(vendorId: string) {
    if (!rfqDraft) return
    setRfqDraft({
      ...rfqDraft,
      rows: rfqDraft.rows.map((r) => ({
        ...r,
        is_chosen: r.vendor_id === vendorId,
      })),
    })
    if (rfqErr) setRfqErr(null)
  }

  async function handleSaveRfq(e: FormEvent) {
    e.preventDefault()
    if (!rfqDraft) return
    setRfqErr(null)

    for (const r of rfqDraft.rows) {
      if (r.priceRaw.trim()) {
        const p = parseMoneyInput(r.priceRaw, currencyOf(r))
        if (!p.valid) {
          setRfqErr(`${r.vendor_name}: ${p.error ?? 'Harga tidak valid.'}`)
          return
        }
        const rate = isForeign(r) ? parseRateInput(r.rateRaw) : null
        if (rate && !rate.valid) {
          setRfqErr(`${r.vendor_name}: ${rate.error}`)
          return
        }
      }
      if (r.shipRaw.trim()) {
        const s = parseMoneyInput(r.shipRaw, currencyOf(r), true)
        if (!s.valid) {
          setRfqErr(`${r.vendor_name}: ${s.error ?? 'Ongkir tidak valid.'}`)
          return
        }
      }
    }

    const locked = pos.some(
      (po) => po.pr_id === rfqDraft.pr.id && !po.voided_at,
    )
    const check = validateQuoteSelection(
      rfqDraft.pr.qty,
      rfqDraft.rows,
      rfqReason,
      locked,
    )
    if (!check.valid) {
      setRfqErr(check.error ?? 'Penawaran belum lengkap.')
      return
    }

    const prevChosen = quotes.find(
      (q) => q.pr_id === rfqDraft.pr.id && q.is_active && q.is_chosen,
    )
    const nextChosen = check.payload.find((q) => q.is_chosen)
    const changed = hasChosenQuoteChanged(prevChosen, nextChosen)
    const prevApproval = rfqDraft.pr.approval_status

    setSavingRfq(true)
    const err = await saveQuotes(
      rfqDraft.pr.id,
      check.payload,
      check.needsReason ? rfqReason.trim() : null,
    )
    setSavingRfq(false)
    if (err) {
      setRfqErr(err)
      return
    }
    const prNumber = rfqDraft.pr.number
    const resetToPending =
      changed && (prevApproval === 'approved' || prevApproval === 'rejected')
    setRfqDraft(null)
    setCasePrId(null)
    if (resetToPending) {
      setBanner({
        targetTab: 2,
        message: `Penawaran ${prNumber} diubah dan menunggu persetujuan lagi.`,
        label: 'Lanjut ke 2 Penawaran',
      })
    } else if (prevApproval === 'approved') {
      setBanner({
        targetTab: 3,
        message: `Penawaran ${prNumber} tersimpan.`,
        label: 'Lanjut ke 3 Pesanan',
      })
    } else {
      setBanner({
        targetTab: 2,
        message: `Penawaran ${prNumber} tersimpan dan menunggu persetujuan.`,
        label: 'Lanjut ke 2 Penawaran',
      })
    }
    toast.success(`Penawaran ${prNumber} disimpan.`)
  }

  async function handleDecide(
    prId: string,
    decision: 'approved' | 'rejected',
  ) {
    if (decision === 'approved') {
      const activeQuotes = quotes.filter(
        (q) => q.pr_id === prId && q.is_active,
      )
      if (activeQuotes.length < 2) {
        openReasonDialog({
          kind: 'approve-single-vendor',
          id: prId,
          title: 'Setujui Penawaran < 2 Vendor',
          description:
            'Penawaran ini memiliki kurang dari 2 vendor pembanding. Isi alasan persetujuan agar tercatat di detail pengadaan.',
          submitLabel: 'Setujui',
          destructive: false,
          placeholder:
            'mis. Vendor tunggal yang siap kirim hari ini / kebutuhan mendesak',
        })
        return
      }
    }
    setDecidingPr(true)
    const err = await decidePr(prId, decision)
    setDecidingPr(false)
    if (err) {
      toast.error(err)
      return
    }
    setCasePrId(null)
    if (decision === 'approved') {
      setBanner({
        targetTab: 3,
        message: 'Permintaan disetujui. Siap terbitkan PO.',
        label: 'Lanjut ke 3 Pesanan',
      })
      toast.success('Permintaan disetujui.')
    } else {
      setBanner(null)
      toast.success('Permintaan ditolak.')
    }
  }

  function openIssuePoModal(prId: string) {
    const pr = prs.find((p) => p.id === prId)
    if (!pr || pr.voided_at) return
    const info = getProcurementCase(pr, quotes, pos)
    if (info.activePo) {
      toast.info(`${info.activePo.number} sudah terbit.`)
      return
    }
    if (pr.approval_status !== 'approved' || !info.chosenQuote) {
      toast.error('Permintaan harus disetujui dan memiliki vendor terpilih.')
      return
    }
    const today = todayISO()
    setPoTargetPrId(prId)
    setPoDate(today)
    setPoEta(
      shiftDateISO(today, Math.max(1, info.chosenQuote.lead_days || 2)),
    )
    setPoShipTo(
      [activeWorkspace?.name, activeWorkspace?.address]
        .filter(Boolean)
        .join(', '),
    )
    setPoReceiveTerms('Periksa fisik saat bongkar; kemasan rusak dikembalikan')
    setPoErr(null)
  }

  async function handleIssuePo(e: FormEvent) {
    e.preventDefault()
    if (!poTargetPrId || issuingPo) return
    setPoErr(null)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(poDate.trim())) {
      setPoErr('Tanggal PO wajib diisi.')
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(poEta.trim())) {
      setPoErr('Target tiba wajib diisi.')
      return
    }
    if (poEta.trim() < poDate.trim()) {
      setPoErr('Target tiba tidak boleh sebelum tanggal PO.')
      return
    }

    setIssuingPo(true)
    const res = await issuePo(poTargetPrId, {
      date: poDate.trim(),
      eta_date: poEta.trim(),
      ship_to: poShipTo.trim() || null,
      receive_terms: poReceiveTerms.trim() || null,
    })
    setIssuingPo(false)
    if (res.error) {
      setPoErr(res.error)
      return
    }
    setPoTargetPrId(null)
    setCasePrId(null)
    setTab(3)
    toast.success('Pesanan Pembelian (PO) diterbitkan.')
  }

  async function handleConfirmReason(e: FormEvent) {
    e.preventDefault()
    if (!reasonTarget) return
    const clean = reasonText.trim()
    if (!clean) {
      setReasonErr('Alasan wajib diisi.')
      return
    }

    setSubmittingReason(true)
    let err: string | null = null
    if (reasonTarget.kind === 'pr') {
      err = await voidPr(reasonTarget.id, clean)
    } else if (reasonTarget.kind === 'po') {
      err = await voidPo(reasonTarget.id, clean)
    } else if (reasonTarget.kind === 'grn') {
      err = await voidGrn(reasonTarget.id, clean)
    } else if (reasonTarget.kind === 'payment') {
      err = await voidVendorPayment(reasonTarget.id, clean)
      if (!err) await reloadTransactions()
    } else if (reasonTarget.kind === 'close-po') {
      err = await closePoShort(reasonTarget.id, clean)
    } else if (reasonTarget.kind === 'inv-rev') {
      err = await resolveVendorInvoice(
        reasonTarget.id,
        'revision_requested',
        clean,
      )
    } else if (reasonTarget.kind === 'inv-allow') {
      err = await resolveVendorInvoice(
        reasonTarget.id,
        'approved_variance',
        clean,
      )
    } else if (reasonTarget.kind === 'approve-single-vendor') {
      err = await decidePr(reasonTarget.id, 'approved', clean)
    }
    setSubmittingReason(false)

    if (err) {
      setReasonErr(err)
      return
    }

    const doneKind = reasonTarget.kind
    const doneId = reasonTarget.id
    setReasonTarget(null)
    setCasePrId(null)

    if (doneKind === 'close-po') {
      const hasInv = vendorInvoices.some(
        (v) => v.po_id === doneId && !v.voided_at,
      )
      if (!hasInv) {
        setBanner({
          targetTab: 5,
          message: 'Sisa PO ditutup. Siap catat tagihan vendor.',
          label: 'Lanjut ke 5 Tagihan',
        })
      }
      toast.success('Sisa pesanan ditutup.')
    } else if (doneKind === 'inv-rev') {
      toast.success('Tagihan ditahan menunggu revisi vendor.')
    } else if (doneKind === 'inv-allow') {
      setBanner({
        targetTab: 6,
        message: 'Selisih tagihan disetujui. Siap dibayar.',
        label: 'Lanjut ke 6 Pembayaran',
      })
      toast.success('Selisih tagihan disetujui.')
    } else if (doneKind === 'grn') {
      toast.success('Penerimaan dibatalkan dan stok dikembalikan.')
    } else if (doneKind === 'payment') {
      toast.success('Pembayaran dibatalkan; tagihan kembali siap dibayar.')
    } else if (doneKind === 'approve-single-vendor') {
      setBanner({
        targetTab: 3,
        message: 'Permintaan disetujui. Siap terbitkan PO.',
        label: 'Lanjut ke 3 Pesanan',
      })
      toast.success('Permintaan disetujui.')
    } else {
      toast.success('Dokumen dibatalkan.')
    }
  }

  function openReasonDialog(opts: ReasonModalState) {
    setReasonText('')
    setReasonErr(null)
    setReasonTarget(opts)
  }

  function openGrnModal(poId: string) {
    const po = pos.find((p) => p.id === poId)
    if (!po || po.voided_at) {
      toast.error('Pesanan tidak aktif.')
      return
    }
    if (po.closed_short) {
      toast.info(`Sisa ${po.number} sudah ditutup.`)
      return
    }
    if (vendorPayments.some((p) => p.po_id === po.id && !p.voided_at)) {
      toast.error('Pesanan ini sudah dibayar.')
      return
    }
    const already = getPoReceivedQty(po.id, grns)
    const remaining = Math.max(
      0,
      Math.round((Number(po.qty_ordered) - already) * 100) / 100,
    )
    if (remaining <= 0) {
      toast.info(`${po.number} sudah diterima lengkap.`)
      return
    }
    setGrnPoId(po.id)
    setGrnRecvRaw(String(remaining))
    setGrnRejRaw('0')
    setGrnDate(todayISO())
    setGrnNote('')
    setGrnErr(null)
  }

  async function handleSaveGrn(e: FormEvent) {
    e.preventDefault()
    if (!grnContext || savingGrn) return
    setGrnErr(null)

    const recvParsed = parseNonNegativeQtyInput(grnRecvRaw)
    if (!recvParsed.valid) {
      setGrnErr(recvParsed.error ?? 'Jumlah diterima tidak valid.')
      return
    }
    const rejParsed = parseNonNegativeQtyInput(grnRejRaw)
    if (!rejParsed.valid) {
      setGrnErr(rejParsed.error ?? 'Jumlah ditolak tidak valid.')
      return
    }

    const input = {
      date: grnDate.trim(),
      qty_received: recvParsed.value,
      qty_rejected: rejParsed.value,
      note: grnNote.trim() || null,
    }
    const check = validateGrnInput(
      grnContext.po,
      grns,
      vendorPayments,
      input,
    )
    if (!check.valid) {
      setGrnErr(check.error ?? 'Data penerimaan belum lengkap.')
      return
    }

    setSavingGrn(true)
    const res = await createGrn(grnContext.po.id, input)
    setSavingGrn(false)
    if (res.error) {
      setGrnErr(res.error)
      return
    }

    const totalAfter = grnContext.received + input.qty_received
    const poNum = grnContext.po.number
    const qtyOrdered = Number(grnContext.po.qty_ordered)
    setGrnPoId(null)
    setCasePrId(null)
    if (totalAfter >= qtyOrdered) {
      setBanner({
        targetTab: 5,
        message: `${poNum} diterima lengkap (${qtyOrdered}/${qtyOrdered}).`,
        label: 'Lanjut ke 5 Tagihan',
      })
    }
    toast.success(`Penerimaan disimpan · Stok +${input.qty_received}.`)
  }

  function openClosePoShortModal(poId: string) {
    const po = pos.find((p) => p.id === poId)
    if (!po) return
    const check = canClosePoShort(po, grns)
    if (!check.allowed) {
      toast.error(check.error ?? 'Sisa PO tidak dapat ditutup.')
      return
    }
    openReasonDialog({
      kind: 'close-po',
      id: po.id,
      title: `Tutup sisa ${po.number}`,
      description: `${check.remaining} ${po.unit} tidak akan dikirim. Wajib isi alasan.`,
      submitLabel: 'Tutup sisa',
      destructive: false,
      placeholder: 'mis. Stok vendor habis untuk sisa pengiriman',
    })
  }

  function openVendorInvModal(poId: string) {
    const po = pos.find((p) => p.id === poId)
    if (!po || po.voided_at) {
      toast.error('Pesanan tidak aktif.')
      return
    }
    const existingInv =
      vendorInvoices.find((v) => v.po_id === po.id && !v.voided_at) ?? null
    const activePay =
      vendorPayments.find((p) => p.po_id === po.id && !p.voided_at) ?? null
    const gate = canRecordVendorInvoice(po, grns, existingInv, activePay)
    if (!gate.allowed) {
      toast.error(gate.error ?? 'Tagihan belum dapat dicatat.')
      return
    }

    // Aturan mockup & bagian C: nomor, jumlah, harga, ongkir selalu KOSONG saat dibuka
    setVinvPoId(po.id)
    setVinvNo('')
    setVinvDate(todayISO())
    setVinvQtyRaw('')
    setVinvPriceRaw('')
    setVinvShipRaw('')
    setVinvErr(null)
  }

  async function handleSaveVendorInvoice(e: FormEvent) {
    e.preventDefault()
    if (!vinvContext || savingVinv) return
    setVinvErr(null)

    const invNo = vinvNo.trim()
    if (!invNo) {
      setVinvErr('Nomor tagihan vendor wajib diisi.')
      return
    }
    const dupInv = findDuplicateVendorInvoice({
      poId: vinvContext.po.id,
      vendorId: vinvContext.po.vendor_id,
      invoiceNumber: invNo,
      pos,
      vendorInvoices,
    })
    if (dupInv) {
      setVinvErr(
        `Nomor tagihan "${invNo}" sudah dipakai untuk vendor ${vinvContext.po.vendor_name}.`,
      )
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vinvDate.trim())) {
      setVinvErr('Tanggal tagihan wajib diisi.')
      return
    }
    const qtyParsed = parseQtyInput(vinvQtyRaw)
    if (!qtyParsed.valid) {
      setVinvErr(qtyParsed.error ?? 'Jumlah ditagih tidak valid.')
      return
    }
    const priceParsed = parseMoneyInput(vinvPriceRaw, vinvContext.currency)
    if (!priceParsed.valid) {
      setVinvErr(priceParsed.error ?? 'Harga satuan tagihan tidak valid.')
      return
    }
    const shipParsed = parseMoneyInput(vinvShipRaw || '0', vinvContext.currency, true)
    if (!shipParsed.valid) {
      setVinvErr(shipParsed.error ?? 'Ongkir tagihan tidak valid.')
      return
    }

    setSavingVinv(true)
    const res = await saveVendorInvoice(vinvContext.po.id, {
      invoice_number: invNo,
      date: vinvDate.trim(),
      qty_billed: qtyParsed.value,
      unit_price: priceParsed.value,
      shipping: shipParsed.value,
    })
    setSavingVinv(false)
    if (res.error) {
      setVinvErr(res.error)
      return
    }

    const billed = calcOrderTotal(
      qtyParsed.value,
      buildPriceFields(
        vinvContext.currency,
        priceParsed.value,
        shipParsed.value,
        vinvContext.po.fx_rate,
      ),
    )
    const evalMatch = evaluateVendorInvoiceMatch(
      vinvContext.po,
      vinvContext.grnQty,
      {
        qty_billed: qtyParsed.value,
        total_amount: billed.totalIDR,
        total_fx: billed.total,
        resolution: 'none',
      },
    )

    setVinvPoId(null)
    setCasePrId(null)
    if (evalMatch.matchOk) {
      setBanner({
        targetTab: 6,
        message: `Tagihan ${invNo} cocok dengan penerimaan.`,
        label: 'Lanjut ke 6 Pembayaran',
      })
    } else {
      setBanner({
        targetTab: 5,
        message: `Tagihan ${invNo} memiliki selisih. Tinjau di tab Tagihan.`,
        label: 'Lihat di 5 Tagihan',
      })
    }
    toast.success(`Tagihan ${invNo} disimpan.`)
  }

  function openPayModal(prId: string) {
    const pr = prs.find((p) => p.id === prId)
    if (!pr) return
    const info = getProcurementCase(
      pr,
      quotes,
      pos,
      grns,
      vendorInvoices,
      vendorPayments,
    )
    if (!info.activePo || !info.vendorInvoice || !info.matchOk) {
      toast.error('Tagihan belum cocok atau belum dicatat.')
      return
    }
    if (info.vendorPayment) {
      toast.info(`${info.vendorPayment.number} sudah dibayar.`)
      return
    }
    setPayPrId(prId)
    setPayMethod('transfer')
    setPayDate(todayISO())
    setPayNote('')
    setPayRateRaw('')
    setPayErr(null)
  }

  async function handlePaySubmit(e: FormEvent) {
    e.preventDefault()
    if (!payContext || paying) return
    setPayErr(null)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(payDate.trim())) {
      setPayErr('Tanggal pembayaran wajib diisi.')
      return
    }
    const rate = isForeign(payContext.po) ? parseRateInput(payRateRaw) : null
    if (rate && !rate.valid) {
      setPayErr(rate.error)
      return
    }
    setPaying(true)
    const res = await payVendorInvoice(payContext.po.id, {
      date: payDate.trim(),
      payment_method: payMethod,
      note: payNote.trim() || null,
      fx_rate: rate?.value ?? null,
    })
    setPaying(false)
    if (res.error) {
      setPayErr(res.error)
      return
    }
    await reloadTransactions()
    setPayPrId(null)
    setCasePrId(null)
    setBanner(null)
    setTab(6)
    toast.success('Pembayaran dicatat ke transaksi pengeluaran.')
  }

  function handleStageAction(
    kind: StageActionKind,
    prId: string,
    poId?: string | null,
  ) {
    if (kind === 'rfq') {
      openRfqForPr(prId)
      return
    }
    if (kind === 'create-po') {
      openIssuePoModal(prId)
      return
    }
    if (kind === 'print-po' && poId) {
      const po = pos.find((p) => p.id === poId)
      if (po) setPrintPreview({ kind: 'po', po })
      return
    }
    if (kind === 'create-grn' && poId) {
      openGrnModal(poId)
      return
    }
    if (kind === 'close-po' && poId) {
      openClosePoShortModal(poId)
      return
    }
    if (kind === 'create-vinv' && poId) {
      openVendorInvModal(poId)
      return
    }
    if (kind === 'pay') {
      openPayModal(prId)
      return
    }
    setCasePrId(prId)
  }

  const paymentPaper = printPreview?.kind === 'payment' && (
    <PaymentPaper
      profile={activeWorkspace}
      po={printPreview.po}
      invoice={printPreview.invoice}
      payment={printPreview.payment}
      vendorCity={formatVendorPlace(
        vendors.find((v) => v.id === printPreview.po.vendor_id),
      )}
    />
  )

  if (loading) return <ProcurementSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />

  const tabMeta: Array<{ id: ProcurementStage; num: string; label: string }> = [
    { id: 1, num: '1', label: 'Permintaan' },
    { id: 2, num: '2', label: 'Penawaran' },
    { id: 3, num: '3', label: 'Pesanan' },
    { id: 4, num: '4', label: 'Penerimaan' },
    { id: 5, num: '5', label: 'Tagihan' },
    { id: 6, num: '6', label: 'Pembayaran' },
  ]

  const currentRowsAll = stages[tab]
  const currentRows =
    filter === 'action' ? currentRowsAll.filter(needsAction) : currentRowsAll

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-[22px] font-bold md:block">
          Pengadaan
        </h1>
        <Button type="button" onClick={() => openNewPr()}>
          <Plus className="h-4 w-4" />
          Buat permintaan
        </Button>
      </FadeIn>

      {banner && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/25 bg-secondary/60 px-3.5 py-2.5 text-xs">
          <span className="font-medium text-secondary-foreground">
            {banner.message}
          </span>
          <Button
            type="button"
            size="sm"
            onClick={() => {
              setTab(banner.targetTab)
              setBanner(null)
            }}
          >
            {banner.label}
          </Button>
        </div>
      )}

      {/* 6 Tab Bernomor Fase 4 + Badge Perlu Tindakan */}
      <div
        role="tablist"
        aria-label="Tahap pengadaan"
        className="grid grid-cols-3 gap-2 xl:grid-cols-6"
      >
        {tabMeta.map((t) => {
          const active = tab === t.id
          const badgeCount = countTabNeedsAction(stages, t.id)
          return (
            <Button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={active}
              variant={active ? 'secondary' : 'outline'}
              onClick={() => {
                setTab(t.id)
                setBanner(null)
              }}
              className={`grid h-auto grid-cols-[auto_1fr] items-center justify-normal gap-x-2 gap-y-1 rounded-lg px-2.5 py-1.5 text-left sm:flex sm:items-center sm:justify-between sm:gap-2 sm:px-3 sm:py-2.5 xl:gap-1.5 xl:px-2 ${
                active ? 'border-primary ring-1 ring-primary' : 'bg-card'
              }`}
            >
              <span
                className={`col-start-1 row-start-1 grid h-5 w-5 shrink-0 place-items-center rounded-full text-[11px] font-bold ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {t.num}
              </span>
              <span className="col-span-2 row-start-2 text-xs font-semibold leading-tight sm:min-w-0 sm:flex-1 sm:truncate sm:text-sm xl:text-xs">
                {t.label}
              </span>
              <Badge
                variant="outline"
                className="col-start-2 row-start-1 shrink-0 justify-self-end bg-background px-1.5 text-[11px] font-bold tabular-nums"
              >
                {badgeCount}
              </Badge>
            </Button>
          )
        })}
      </div>

      {execSchemaMissing && tab >= 4 && (
        <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-muted px-3.5 py-2.5 text-xs text-warning">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Tahap Penerimaan, Tagihan, dan Pembayaran memerlukan Migrasi 05 (
            <code>20261214_05_procurement_execution.sql</code>) di SQL Editor
            Supabase.
          </span>
        </div>
      )}

      <FadeTab key={tab}>
        <Card className="overflow-hidden">
          <CardHeader className="flex-row flex-wrap items-center justify-between gap-2 space-y-0 border-b border-border py-3.5">
            <CardTitle className="text-base font-semibold">
              {tabMeta.find((t) => t.id === tab)?.num}.{' '}
              {tabMeta.find((t) => t.id === tab)?.label}
            </CardTitle>
            <Tabs
              value={filter}
              onValueChange={(v) => setFilter(v as ProcFilter)}
            >
              <TabsList>
                <TabsTrigger value="action">Perlu tindakan</TabsTrigger>
                <TabsTrigger value="all">Semua</TabsTrigger>
              </TabsList>
            </Tabs>
          </CardHeader>

          <CardContent className="p-0">
            {currentRows.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                <p className="text-sm font-semibold">
                  Tidak ada data pada saringan ini
                </p>
                <p className="text-xs text-muted-foreground">
                  {filter === 'action'
                    ? 'Semua dokumen di tahap ini sudah ditindaklanjuti. Ubah filter ke "Semua" untuk melihat riwayat.'
                    : 'Klik "Buat permintaan" untuk memulai pengadaan baru.'}
                </p>
              </div>
            ) : (
              <>
                {/* Desktop Table */}
                <div className="hidden md:block">
                  {tab === 1 && (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>No PR</TableHead>
                          <TableHead>Tanggal</TableHead>
                          <TableHead>Barang</TableHead>
                          <TableHead className="text-right">Jumlah</TableHead>
                          <TableHead>Peminta</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {stages[1]
                          .filter((r) => filter === 'all' || needsAction(r))
                          .map((r) => (
                            <TableRow key={r.key}>
                              <TableCell className="font-semibold">
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-auto p-0 font-semibold"
                                  onClick={() => setCasePrId(r.prId)}
                                >
                                  {r.number}
                                </Button>
                              </TableCell>
                              <TableCell className="text-muted-foreground">
                                {formatDateShortID(r.date)}
                              </TableCell>
                              <TableCell>{r.itemName}</TableCell>
                              <TableCell className="text-right tabular-nums">
                                {r.qtyLabel}
                              </TableCell>
                              <TableCell>{r.requester}</TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={statusBadgeClass(r.status)}
                                >
                                  {r.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    r.status === 'Selesai'
                                      ? 'outline'
                                      : 'default'
                                  }
                                  onClick={() =>
                                    handleStageAction(r.actionKind, r.prId)
                                  }
                                >
                                  {r.actionLabel}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  )}

                  {tab === 2 && (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>No PR</TableHead>
                          <TableHead>Barang</TableHead>
                          <TableHead className="text-right">Vendor</TableHead>
                          <TableHead>Terpilih</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {stages[2]
                          .filter((r) => filter === 'all' || needsAction(r))
                          .map((r) => (
                            <TableRow key={r.key}>
                              <TableCell className="font-semibold">
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-auto p-0 font-semibold"
                                  onClick={() => setCasePrId(r.prId)}
                                >
                                  {r.number}
                                </Button>
                              </TableCell>
                              <TableCell>{r.itemName}</TableCell>
                              <TableCell className="text-right tabular-nums">
                                {r.vendorCount}
                              </TableCell>
                              <TableCell>{r.chosenVendor}</TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">
                                {r.total > 0 ? formatIDR(r.total) : '—'}
                                <OriginalNote amount={r.original} />
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={statusBadgeClass(r.status)}
                                >
                                  {r.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    r.status === 'Selesai'
                                      ? 'outline'
                                      : 'default'
                                  }
                                  onClick={() =>
                                    handleStageAction(r.actionKind, r.prId)
                                  }
                                >
                                  {r.actionLabel}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  )}

                  {tab === 3 && (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>No PO</TableHead>
                          <TableHead>Vendor</TableHead>
                          <TableHead>Barang</TableHead>
                          <TableHead className="text-right">Jumlah</TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {stages[3]
                          .filter((r) => filter === 'all' || needsAction(r))
                          .map((r) => (
                            <TableRow key={r.key}>
                              <TableCell className="font-semibold">
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-auto p-0 font-semibold"
                                  onClick={() => setCasePrId(r.prId)}
                                >
                                  {r.number}
                                </Button>
                              </TableCell>
                              <TableCell>{r.vendorName}</TableCell>
                              <TableCell>{r.itemName}</TableCell>
                              <TableCell className="text-right tabular-nums">
                                {r.qtyLabel}
                              </TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">
                                {formatIDR(r.total)}
                                <OriginalNote amount={r.original} />
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={statusBadgeClass(r.status)}
                                >
                                  {r.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    r.status === 'Selesai'
                                      ? 'outline'
                                      : 'default'
                                  }
                                  onClick={() =>
                                    handleStageAction(
                                      r.actionKind,
                                      r.prId,
                                      r.poId,
                                    )
                                  }
                                >
                                  {r.actionLabel}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  )}

                  {tab === 4 && (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>No</TableHead>
                          <TableHead>PO</TableHead>
                          <TableHead className="text-right">Dipesan</TableHead>
                          <TableHead className="text-right">Diterima</TableHead>
                          <TableHead className="text-right">Ditolak</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {stages[4]
                          .filter((r) => filter === 'all' || needsAction(r))
                          .map((r) => (
                            <TableRow key={r.key}>
                              <TableCell className="font-semibold">
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-auto p-0 font-semibold"
                                  onClick={() => setCasePrId(r.prId)}
                                >
                                  {r.number}
                                </Button>
                              </TableCell>
                              <TableCell>{r.poNumber}</TableCell>
                              <TableCell className="text-right tabular-nums">
                                {r.orderedLabel}
                              </TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">
                                {r.receivedLabel}
                              </TableCell>
                              <TableCell className="text-right tabular-nums">
                                {r.rejectedLabel}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={statusBadgeClass(r.status)}
                                >
                                  {r.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right">
                                <div className="flex justify-end gap-1.5">
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant={
                                      r.status === 'Selesai'
                                        ? 'outline'
                                        : 'default'
                                    }
                                    onClick={() =>
                                      handleStageAction(
                                        r.actionKind,
                                        r.prId,
                                        r.poId,
                                      )
                                    }
                                  >
                                    {r.actionLabel}
                                  </Button>
                                  {r.canClose && (
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="outline"
                                      onClick={() =>
                                        handleStageAction(
                                          'close-po',
                                          r.prId,
                                          r.poId,
                                        )
                                      }
                                    >
                                      Tutup sisa
                                    </Button>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  )}

                  {tab === 5 && (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>No tagihan</TableHead>
                          <TableHead>PO</TableHead>
                          <TableHead className="text-right">Diterima</TableHead>
                          <TableHead className="text-right">Ditagih</TableHead>
                          <TableHead className="text-right">Selisih</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {stages[5]
                          .filter((r) => filter === 'all' || needsAction(r))
                          .map((r) => (
                            <TableRow key={r.key}>
                              <TableCell className="font-semibold">
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-auto p-0 font-semibold"
                                  onClick={() => setCasePrId(r.prId)}
                                >
                                  {r.number}
                                </Button>
                              </TableCell>
                              <TableCell>{r.poNumber}</TableCell>
                              <TableCell className="text-right tabular-nums">
                                {r.receivedLabel}
                              </TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">
                                {r.billedAmount !== null
                                  ? formatMoney(r.billedAmount, r.currency)
                                  : '—'}
                              </TableCell>
                              <TableCell
                                className={`text-right tabular-nums ${
                                  r.diff !== 0
                                    ? 'font-semibold text-expense-foreground'
                                    : ''
                                }`}
                              >
                                {r.billedAmount === null
                                  ? '—'
                                  : fmtNetMoney(r.diff, r.currency)}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={statusBadgeClass(r.status)}
                                >
                                  {r.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    r.status === 'Selesai'
                                      ? 'outline'
                                      : 'default'
                                  }
                                  onClick={() =>
                                    handleStageAction(
                                      r.actionKind,
                                      r.prId,
                                      r.poId,
                                    )
                                  }
                                >
                                  {r.actionLabel}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  )}

                  {tab === 6 && (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>No</TableHead>
                          <TableHead>Vendor</TableHead>
                          <TableHead className="text-right">Jumlah</TableHead>
                          <TableHead>Tanggal</TableHead>
                          <TableHead>Status</TableHead>
                          <TableHead className="text-right">Aksi</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {stages[6]
                          .filter((r) => filter === 'all' || needsAction(r))
                          .map((r) => (
                            <TableRow key={r.key}>
                              <TableCell className="font-semibold">
                                <Button
                                  type="button"
                                  variant="link"
                                  className="h-auto p-0 font-semibold"
                                  onClick={() => setCasePrId(r.prId)}
                                >
                                  {r.number}
                                </Button>
                              </TableCell>
                              <TableCell>{r.vendorName}</TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">
                                {formatIDR(r.amount)}
                                <OriginalNote amount={r.original} />
                              </TableCell>
                              <TableCell className="text-muted-foreground">
                                {formatDateShortID(r.date)}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant="outline"
                                  className={statusBadgeClass(r.status)}
                                >
                                  {r.status}
                                </Badge>
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  size="sm"
                                  variant={
                                    r.status === 'Selesai'
                                      ? 'outline'
                                      : 'default'
                                  }
                                  onClick={() =>
                                    handleStageAction(
                                      r.actionKind,
                                      r.prId,
                                      r.poId,
                                    )
                                  }
                                >
                                  {r.actionLabel}
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  )}
                </div>

                {/* Mobile Cards */}
                <div className="divide-y divide-border md:hidden">
                  {tab === 1 &&
                    stages[1]
                      .filter((r) => filter === 'all' || needsAction(r))
                      .map((r) => (
                        <div key={r.key} className="space-y-2 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              type="button"
                              variant="link"
                              className="h-auto p-0 font-semibold"
                              onClick={() => setCasePrId(r.prId)}
                            >
                              {r.number}
                            </Button>
                            <Badge
                              variant="outline"
                              className={statusBadgeClass(r.status)}
                            >
                              {r.status}
                            </Badge>
                          </div>
                          <p className="text-sm font-semibold">
                            {r.itemName} · {r.qtyLabel}
                          </p>
                          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              {formatDateShortID(r.date)} · {r.requester}
                            </span>
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                r.status === 'Selesai' ? 'outline' : 'default'
                              }
                              onClick={() =>
                                handleStageAction(r.actionKind, r.prId)
                              }
                            >
                              {r.actionLabel}
                            </Button>
                          </div>
                        </div>
                      ))}

                  {tab === 2 &&
                    stages[2]
                      .filter((r) => filter === 'all' || needsAction(r))
                      .map((r) => (
                        <div key={r.key} className="space-y-2 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              type="button"
                              variant="link"
                              className="h-auto p-0 font-semibold"
                              onClick={() => setCasePrId(r.prId)}
                            >
                              {r.number}
                            </Button>
                            <Badge
                              variant="outline"
                              className={statusBadgeClass(r.status)}
                            >
                              {r.status}
                            </Badge>
                          </div>
                          <p className="text-sm font-semibold">{r.itemName}</p>
                          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              {r.vendorCount} vendor · {r.chosenVendor}
                            </span>
                            <div className="shrink-0 text-right font-bold tabular-nums text-foreground">
                              {r.total > 0 ? formatIDR(r.total) : '—'}
                              <OriginalNote amount={r.original} />
                            </div>
                          </div>
                          <div>
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                r.status === 'Selesai' ? 'outline' : 'default'
                              }
                              onClick={() =>
                                handleStageAction(r.actionKind, r.prId)
                              }
                            >
                              {r.actionLabel}
                            </Button>
                          </div>
                        </div>
                      ))}

                  {tab === 3 &&
                    stages[3]
                      .filter((r) => filter === 'all' || needsAction(r))
                      .map((r) => (
                        <div key={r.key} className="space-y-2 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              type="button"
                              variant="link"
                              className="h-auto p-0 font-semibold"
                              onClick={() => setCasePrId(r.prId)}
                            >
                              {r.number}
                            </Button>
                            <Badge
                              variant="outline"
                              className={statusBadgeClass(r.status)}
                            >
                              {r.status}
                            </Badge>
                          </div>
                          <p className="text-sm font-semibold">
                            {r.itemName} ({r.qtyLabel})
                          </p>
                          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>{r.vendorName}</span>
                            <div className="shrink-0 text-right font-bold tabular-nums text-foreground">
                              {formatIDR(r.total)}
                              <OriginalNote amount={r.original} />
                            </div>
                          </div>
                          <div>
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                r.status === 'Selesai' ? 'outline' : 'default'
                              }
                              onClick={() =>
                                handleStageAction(r.actionKind, r.prId, r.poId)
                              }
                            >
                              {r.actionLabel}
                            </Button>
                          </div>
                        </div>
                      ))}

                  {tab === 4 &&
                    stages[4]
                      .filter((r) => filter === 'all' || needsAction(r))
                      .map((r) => (
                        <div key={r.key} className="space-y-2 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              type="button"
                              variant="link"
                              className="h-auto p-0 font-semibold"
                              onClick={() => setCasePrId(r.prId)}
                            >
                              {r.number}
                            </Button>
                            <Badge
                              variant="outline"
                              className={statusBadgeClass(r.status)}
                            >
                              {r.status}
                            </Badge>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>{r.poNumber}</span>
                            <span>
                              Terima:{' '}
                              <b className="tabular-nums text-foreground">
                                {r.receivedLabel}
                              </b>{' '}
                              / {r.orderedLabel} (Tolak {r.rejectedLabel})
                            </span>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                r.status === 'Selesai' ? 'outline' : 'default'
                              }
                              onClick={() =>
                                handleStageAction(r.actionKind, r.prId, r.poId)
                              }
                            >
                              {r.actionLabel}
                            </Button>
                            {r.canClose && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                onClick={() =>
                                  handleStageAction(
                                    'close-po',
                                    r.prId,
                                    r.poId,
                                  )
                                }
                              >
                                Tutup sisa
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}

                  {tab === 5 &&
                    stages[5]
                      .filter((r) => filter === 'all' || needsAction(r))
                      .map((r) => (
                        <div key={r.key} className="space-y-2 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              type="button"
                              variant="link"
                              className="h-auto p-0 font-semibold"
                              onClick={() => setCasePrId(r.prId)}
                            >
                              {r.number}
                            </Button>
                            <Badge
                              variant="outline"
                              className={statusBadgeClass(r.status)}
                            >
                              {r.status}
                            </Badge>
                          </div>
                          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              {r.poNumber} · Terima {r.receivedLabel}
                            </span>
                            <span>
                              Tagih:{' '}
                              <b className="tabular-nums text-foreground">
                                {r.billedAmount !== null
                                  ? formatMoney(r.billedAmount, r.currency)
                                  : '—'}
                              </b>
                              {r.billedAmount !== null &&
                                ` · Selisih: ${fmtNetMoney(r.diff, r.currency)}`}
                            </span>
                          </div>
                          <div>
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                r.status === 'Selesai' ? 'outline' : 'default'
                              }
                              onClick={() =>
                                handleStageAction(r.actionKind, r.prId, r.poId)
                              }
                            >
                              {r.actionLabel}
                            </Button>
                          </div>
                        </div>
                      ))}

                  {tab === 6 &&
                    stages[6]
                      .filter((r) => filter === 'all' || needsAction(r))
                      .map((r) => (
                        <div key={r.key} className="space-y-2 p-3.5">
                          <div className="flex items-center justify-between gap-2">
                            <Button
                              type="button"
                              variant="link"
                              className="h-auto p-0 font-semibold"
                              onClick={() => setCasePrId(r.prId)}
                            >
                              {r.number}
                            </Button>
                            <Badge
                              variant="outline"
                              className={statusBadgeClass(r.status)}
                            >
                              {r.status}
                            </Badge>
                          </div>
                          <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                            <span>
                              {r.vendorName} · {formatDateShortID(r.date)}
                            </span>
                            <div className="shrink-0 text-right font-bold tabular-nums text-foreground">
                              {formatIDR(r.amount)}
                              <OriginalNote amount={r.original} />
                            </div>
                          </div>
                          <div>
                            <Button
                              type="button"
                              size="sm"
                              variant={
                                r.status === 'Selesai' ? 'outline' : 'default'
                              }
                              onClick={() =>
                                handleStageAction(r.actionKind, r.prId, r.poId)
                              }
                            >
                              {r.actionLabel}
                            </Button>
                          </div>
                        </div>
                      ))}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </FadeTab>

      {/* Dialog Buat Permintaan (PR) */}
      <Dialog open={prOpen} onOpenChange={setPrOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Buat Permintaan</DialogTitle>
            <DialogDescription>
              Pengajuan pembelian barang sebelum meminta penawaran vendor.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleCreatePr} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="pr-item">Barang</Label>
              <Select value={prItemId} onValueChange={setPrItemId}>
                <SelectTrigger id="pr-item">
                  <SelectValue placeholder="Pilih barang" />
                </SelectTrigger>
                <SelectContent>
                  {activeItems.map((it) => (
                    <SelectItem key={it.id} value={it.id}>
                      {it.name} ({it.unit})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pr-qty">Jumlah</Label>
                <Input
                  id="pr-qty"
                  type="text"
                  inputMode="decimal"
                  value={prQtyRaw}
                  onChange={(e) => {
                    setPrQtyRaw(e.target.value)
                    if (prErr) setPrErr(null)
                  }}
                  placeholder="10"
                  className="tabular-nums"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pr-need">Tanggal butuh</Label>
                <Input
                  id="pr-need"
                  type="date"
                  required
                  min={prDate}
                  value={prNeedDate}
                  onChange={(e) => setPrNeedDate(e.target.value)}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pr-date">Tanggal permintaan</Label>
                <Input
                  id="pr-date"
                  type="date"
                  required
                  value={prDate}
                  onChange={(e) => setPrDate(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="pr-requester">Peminta</Label>
                <Input
                  id="pr-requester"
                  list="pr-requester-list"
                  value={prRequester}
                  onChange={(e) => {
                    setPrRequester(e.target.value)
                    if (prErr) setPrErr(null)
                  }}
                  placeholder="Nama peminta"
                />
                <datalist id="pr-requester-list">
                  {requesterSuggestions.map((name) => (
                    <option key={name} value={name} />
                  ))}
                </datalist>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pr-approver">Penyetuju</Label>
              <Input
                id="pr-approver"
                list="pr-approver-list"
                value={prApprover}
                onChange={(e) => {
                  setPrApprover(e.target.value)
                  if (prErr) setPrErr(null)
                }}
                placeholder="Nama penyetuju"
              />
              <datalist id="pr-approver-list">
                {approverSuggestions.map((name) => (
                  <option key={name} value={name} />
                ))}
              </datalist>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pr-note">Keperluan</Label>
              <Input
                id="pr-note"
                value={prNote}
                onChange={(e) => setPrNote(e.target.value)}
                placeholder="Keperluan pembelian"
              />
            </div>
            {prErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {prErr}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPrOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit" disabled={savingPr}>
                {savingPr && <Loader2 className="h-4 w-4 animate-spin" />}
                Simpan
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog Bandingkan Penawaran (RFQ) dari Daftar Harga Vendor */}
      <Dialog
        open={Boolean(rfqDraft)}
        onOpenChange={(o) => {
          if (!o) setRfqDraft(null)
        }}
      >
        <DialogContent className="max-h-[92vh] max-w-5xl overflow-y-auto">
          {rfqDraft && (
            <>
              <DialogHeader>
                <DialogTitle>Bandingkan Penawaran</DialogTitle>
                <DialogDescription>
                  {rfqDraft.pr.number} · {rfqDraft.pr.item_name} (
                  {rfqDraft.pr.qty} {rfqDraft.pr.unit}) · Harga acuan:{' '}
                  {formatIDR(rfqDraft.pr.ref_price)}/{rfqDraft.pr.unit}
                </DialogDescription>
              </DialogHeader>

              <form onSubmit={handleSaveRfq} className="space-y-4">
                <RadioGroup
                  value={
                    rfqDraft.rows.find((r) => r.is_chosen)?.vendor_id ?? ''
                  }
                  onValueChange={pickRfqVendor}
                >
                  {/* Desktop table */}
                  <div className="hidden overflow-x-auto rounded-lg border border-border md:block">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-12">Pilih</TableHead>
                          <TableHead>Vendor</TableHead>
                          <TableHead>Harga/{rfqDraft.pr.unit}</TableHead>
                          <TableHead className="text-right">Jumlah</TableHead>
                          <TableHead>
                            {rfqDraft.rows.some(isForeign) ? 'Ongkir' : 'Ongkir (Rp)'}
                          </TableHead>
                          <TableHead className="text-right">Total</TableHead>
                          <TableHead>Lama kirim</TableHead>
                          <TableHead>Termin</TableHead>
                          <TableHead className="text-right">
                            Selisih acuan
                          </TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {rfqDraft.rows.map((r, idx) => {
                          const m = evaluateQuoteRow(
                            rfqDraft.pr.qty,
                            rfqDraft.pr.ref_price,
                            rfqStats.minTotal,
                            r,
                          )
                          return (
                            <TableRow key={r.vendor_id}>
                              <TableCell>
                                <RadioGroupItem
                                  value={r.vendor_id}
                                  disabled={!m.hasPrice}
                                  aria-label={`Pilih ${r.vendor_name}`}
                                />
                              </TableCell>
                              <TableCell>
                                <div className="font-semibold">
                                  {r.vendor_name}
                                </div>
                                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                                  <span>
                                    {r.source_date
                                      ? `Dari daftar harga, ${formatDateShortID(r.source_date)}`
                                      : 'Belum ada di daftar harga'}
                                  </span>
                                  {r.is_modified && (
                                    <Badge
                                      variant="outline"
                                      className="border-transparent bg-warning-muted px-1.5 py-0 text-[10px] text-warning"
                                    >
                                      diubah
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1.5">
                                  {isForeign(r) && (
                                    <span className="w-8 text-xs text-muted-foreground">
                                      {r.currency}
                                    </span>
                                  )}
                                  <Input
                                    type="text"
                                    inputMode="decimal"
                                    value={r.priceRaw}
                                    onChange={(e) =>
                                      updateRfqRow(idx, {
                                        priceRaw: moneyDraft(e.target.value, currencyOf(r)),
                                      })
                                    }
                                    placeholder="Kosong"
                                    className="w-28 tabular-nums"
                                    aria-label={`Harga ${r.vendor_name}`}
                                  />
                                </div>
                                {isForeign(r) && (
                                  <div className="mt-1.5 flex items-center gap-1.5">
                                    <span className="w-8 text-xs text-muted-foreground">
                                      Kurs
                                    </span>
                                    <Input
                                      type="text"
                                      inputMode="decimal"
                                      value={r.rateRaw}
                                      onChange={(e) =>
                                        updateRfqRow(idx, { rateRaw: rateDraft(e.target.value, currencyOf(r)) })
                                      }
                                      placeholder="mis. 16.250"
                                      className="w-28 tabular-nums"
                                      aria-label={`Kurs ${r.currency} ${r.vendor_name}`}
                                    />
                                  </div>
                                )}
                              </TableCell>
                              <TableCell className="text-right whitespace-nowrap tabular-nums">
                                {rfqDraft.pr.qty} {rfqDraft.pr.unit}
                              </TableCell>
                              <TableCell>
                                <div className="flex items-center gap-1.5">
                                  {isForeign(r) && (
                                    <span className="text-xs text-muted-foreground">
                                      {r.currency}
                                    </span>
                                  )}
                                  <Input
                                    type="text"
                                    inputMode="decimal"
                                    value={r.shipRaw}
                                    onChange={(e) =>
                                      updateRfqRow(idx, {
                                        shipRaw: moneyDraft(e.target.value, currencyOf(r)),
                                      })
                                    }
                                    placeholder="0"
                                    className="w-24 tabular-nums"
                                    aria-label={`Ongkir ${r.vendor_name}`}
                                  />
                                </div>
                              </TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">
                                <div>
                                  {m.total !== null ? formatIDR(m.total) : '—'}
                                </div>
                                <OriginalNote amount={m.original} />
                                {m.isCheapest && (
                                  <Badge
                                    variant="outline"
                                    className="mt-1 border-transparent bg-income-muted text-[10px] text-income-foreground"
                                  >
                                    Termurah
                                  </Badge>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap">
                                {r.lead_days ? `${r.lead_days} hari` : '—'}
                              </TableCell>
                              <TableCell>
                                <Badge variant="outline" className="whitespace-nowrap">
                                  {r.payment_term}
                                </Badge>
                              </TableCell>
                              <TableCell
                                className={`text-right font-semibold tabular-nums ${
                                  m.diffRef === null
                                    ? ''
                                    : m.diffRef <= 0
                                      ? 'text-income-foreground'
                                      : 'text-expense-foreground'
                                }`}
                              >
                                {m.diffRef === null ? '—' : fmtNet(m.diffRef)}
                              </TableCell>
                            </TableRow>
                          )
                        })}
                      </TableBody>
                    </Table>
                  </div>

                  {/* Mobile cards */}
                  <div className="space-y-2.5 md:hidden">
                    {rfqDraft.rows.map((r, idx) => {
                      const m = evaluateQuoteRow(
                        rfqDraft.pr.qty,
                        rfqDraft.pr.ref_price,
                        rfqStats.minTotal,
                        r,
                      )
                      return (
                        <div
                          key={r.vendor_id}
                          className="space-y-2.5 rounded-lg border border-border p-3"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-2">
                              <RadioGroupItem
                                id={`rfq-pick-mob-${idx}`}
                                value={r.vendor_id}
                                disabled={!m.hasPrice}
                              />
                              <Label
                                htmlFor={`rfq-pick-mob-${idx}`}
                                className="cursor-pointer font-semibold"
                              >
                                {r.vendor_name}
                              </Label>
                            </div>
                            {m.isCheapest ? (
                              <Badge
                                variant="outline"
                                className="border-transparent bg-income-muted text-income-foreground"
                              >
                                Termurah
                              </Badge>
                            ) : (
                              <Badge variant="outline" className="shrink-0 whitespace-nowrap">
                                {r.payment_term}
                              </Badge>
                            )}
                          </div>
                          <p className="text-[11px] text-muted-foreground">
                            {r.source_date
                              ? `Dari daftar harga, ${formatDateShortID(r.source_date)}`
                              : 'Belum ada di daftar harga'}
                            {r.is_modified ? ' · diubah' : ''}
                          </p>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <Label className="text-[11px] text-muted-foreground">
                                Harga/{rfqDraft.pr.unit}
                                {isForeign(r) && ` (${r.currency})`}
                              </Label>
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={r.priceRaw}
                                onChange={(e) =>
                                  updateRfqRow(idx, {
                                    priceRaw: moneyDraft(e.target.value, currencyOf(r)),
                                  })
                                }
                                placeholder="Kosong"
                                className="tabular-nums"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[11px] text-muted-foreground">
                                Ongkir ({currencyLabel(currencyOf(r))})
                              </Label>
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={r.shipRaw}
                                onChange={(e) =>
                                  updateRfqRow(idx, {
                                    shipRaw: moneyDraft(e.target.value, currencyOf(r)),
                                  })
                                }
                                placeholder="0"
                                className="tabular-nums"
                              />
                            </div>
                            {isForeign(r) && (
                              <div className="col-span-2 space-y-1">
                                <Label
                                  htmlFor={`rfq-rate-mob-${idx}`}
                                  className="text-[11px] text-muted-foreground"
                                >
                                  Kurs (Rp per 1 {r.currency})
                                </Label>
                                <Input
                                  id={`rfq-rate-mob-${idx}`}
                                  type="text"
                                  inputMode="decimal"
                                  value={r.rateRaw}
                                  onChange={(e) =>
                                    updateRfqRow(idx, { rateRaw: rateDraft(e.target.value, currencyOf(r)) })
                                  }
                                  placeholder="mis. 16.250"
                                  className="tabular-nums"
                                />
                              </div>
                            )}
                          </div>
                          <div className="flex justify-between text-xs text-muted-foreground">
                            <span>
                              Total:{' '}
                              <b className="tabular-nums text-foreground">
                                {m.total !== null ? formatIDR(m.total) : '—'}
                              </b>
                              <OriginalNote amount={m.original} />
                            </span>
                            <span>
                              Selisih acuan:{' '}
                              <b className="tabular-nums text-foreground">
                                {m.diffRef === null ? '—' : fmtNet(m.diffRef)}
                              </b>
                            </span>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                </RadioGroup>

                {rfqStats.needsReason && (
                  <div className="space-y-1.5">
                    <Label htmlFor="rfq-reason">
                      Alasan memilih vendor bukan termurah
                    </Label>
                    <Input
                      id="rfq-reason"
                      value={rfqReason}
                      onChange={(e) => {
                        setRfqReason(e.target.value)
                        if (rfqErr) setRfqErr(null)
                      }}
                      placeholder="Wajib diisi jika tidak memilih total termurah"
                    />
                  </div>
                )}

                {rfqErr && (
                  <p className="rounded-md bg-expense-muted px-3 py-2 text-xs font-medium text-expense-foreground">
                    {rfqErr}
                  </p>
                )}

                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setRfqDraft(null)}
                  >
                    Batal
                  </Button>
                  <Button type="submit" disabled={savingRfq}>
                    {savingRfq && <Loader2 className="h-4 w-4 animate-spin" />}
                    Simpan penawaran
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Terbitkan Pesanan (PO) */}
      <Dialog
        open={Boolean(poCase)}
        onOpenChange={(o) => {
          if (!o) setPoTargetPrId(null)
        }}
      >
        <DialogContent className="max-w-md">
          {poCase && (
            <>
              <DialogHeader>
                <DialogTitle>
                  Terbitkan{' '}
                  {nextPoNumber(pos, poDate, activeWorkspace?.po_number_format)}
                </DialogTitle>
                <DialogDescription>
                  Dari {poCase.pr.number} ({poCase.pr.approver})
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleIssuePo} className="space-y-3">
                <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Barang</span>
                    <span className="font-semibold">
                      {poCase.pr.item_name} ({poCase.pr.qty} {poCase.pr.unit})
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Vendor</span>
                    <span className="font-semibold">
                      {poCase.chosenQuote?.vendor_name} (
                      {poCase.chosenQuote?.payment_term ?? 'Net 14'})
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Total PO</span>
                    <div className="text-right font-bold tabular-nums">
                      {poCase.chosenQuote
                        ? formatIDR(
                            calcOrderTotal(poCase.pr.qty, poCase.chosenQuote).totalIDR,
                          )
                        : '—'}
                      {poCase.chosenQuote && (
                        <OriginalNote
                          amount={getOriginalTotal(poCase.pr.qty, poCase.chosenQuote)}
                        />
                      )}
                    </div>
                  </div>
                  {isForeign(poCase.chosenQuote) && (
                    <>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground">Kurs PO</span>
                        <span className="font-semibold tabular-nums">
                          {formatRate(poCase.chosenQuote?.fx_rate)}
                        </span>
                      </div>
                      <p className="text-muted-foreground">
                        Kurs ini terkunci setelah PO terbit. Untuk menggantinya, ubah
                        dulu di penawaran (perlu disetujui ulang).
                      </p>
                    </>
                  )}
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="po-date">Tanggal PO</Label>
                    <Input
                      id="po-date"
                      type="date"
                      required
                      value={poDate}
                      onChange={(e) => setPoDate(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="po-eta">Target tiba</Label>
                    <Input
                      id="po-eta"
                      type="date"
                      required
                      min={poDate}
                      value={poEta}
                      onChange={(e) => setPoEta(e.target.value)}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="po-ship">Alamat pengiriman</Label>
                  <Input
                    id="po-ship"
                    value={poShipTo}
                    onChange={(e) => setPoShipTo(e.target.value)}
                    placeholder="Gudang utama usaha"
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="po-terms">Syarat terima</Label>
                  <Input
                    id="po-terms"
                    value={poReceiveTerms}
                    onChange={(e) => setPoReceiveTerms(e.target.value)}
                  />
                </div>
                {poErr && (
                  <p className="text-xs font-medium text-expense-foreground">
                    {poErr}
                  </p>
                )}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPoTargetPrId(null)}
                  >
                    Batal
                  </Button>
                  <Button type="submit" disabled={issuingPo}>
                    {issuingPo && <Loader2 className="h-4 w-4 animate-spin" />}
                    Terbitkan PO
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Detail Pengadaan (Garis waktu + Aksi rata kanan bawah) */}
      <Dialog
        open={Boolean(activeCase)}
        onOpenChange={(o) => {
          if (!o) setCasePrId(null)
        }}
      >
        <DialogContent className="max-h-[92vh] max-w-2xl overflow-y-auto">
          {activeCase && (
            <>
              <DialogHeader>
                <DialogTitle>
                  {activeCase.pr.number} — {activeCase.pr.item_name}
                </DialogTitle>
                <DialogDescription>
                  {activeCase.pr.qty} {activeCase.pr.unit} · Peminta:{' '}
                  {activeCase.pr.requester} · Penyetuju:{' '}
                  {activeCase.pr.approver}
                </DialogDescription>
              </DialogHeader>

              <div className="space-y-3">
                {/* Timeline 6 tahap aktif Fase 4 */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(
                    [
                      'Permintaan',
                      'Penawaran',
                      'Pesanan',
                      'Penerimaan',
                      'Tagihan',
                      'Pembayaran',
                    ] as const
                  ).map((step, i) => {
                    const stageIdx = activeCase.vendorPayment
                      ? 7
                      : activeCase.vendorInvoice
                        ? 5
                        : activeCase.grnQty > 0
                          ? 4
                          : activeCase.activePo
                            ? 3
                            : activeCase.quotes.length > 0
                              ? 2
                              : 1
                    const done = !activeCase.pr.voided_at && i + 1 < stageIdx
                    const current =
                      !activeCase.pr.voided_at && i + 1 === stageIdx
                    return (
                      <div key={step} className="flex items-center gap-1.5">
                        {i > 0 && (
                          <span className="text-muted-foreground">→</span>
                        )}
                        <Badge
                          variant="outline"
                          className={
                            done
                              ? 'border-transparent bg-income-muted text-income-foreground'
                              : current
                                ? 'border-primary bg-secondary text-secondary-foreground'
                                : 'text-muted-foreground'
                          }
                        >
                          {step}
                        </Badge>
                      </div>
                    )
                  })}
                </div>

                {/* Box 1: Permintaan & Persetujuan */}
                <div className="space-y-1.5 rounded-lg border border-border p-3 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-sm">
                      Permintaan &amp; Persetujuan
                    </span>
                    <Badge
                      variant="outline"
                      className={statusBadgeClass(
                        activeCase.pr.voided_at ||
                          activeCase.pr.approval_status === 'rejected'
                          ? 'Bermasalah'
                          : activeCase.pr.approval_status === 'approved'
                            ? 'Selesai'
                            : 'Menunggu',
                      )}
                    >
                      {activeCase.pr.voided_at
                        ? 'Dibatalkan'
                        : activeCase.pr.approval_status === 'approved'
                          ? 'Disetujui'
                          : activeCase.pr.approval_status === 'rejected'
                            ? 'Ditolak'
                            : 'Menunggu'}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">
                    Tanggal {formatDateShortID(activeCase.pr.date)} · Butuh{' '}
                    {formatDateShortID(activeCase.pr.need_date)}
                    {activeCase.pr.note ? ` · ${activeCase.pr.note}` : ''}
                    {activeCase.pr.void_reason
                      ? ` · Alasan batal: ${activeCase.pr.void_reason}`
                      : ''}
                  </p>
                  {activeCase.pr.approval_note && (
                    <p className="text-muted-foreground">
                      {activeCase.pr.approval_status === 'rejected'
                        ? 'Catatan penolakan'
                        : 'Alasan persetujuan'}
                      : {activeCase.pr.approval_note}
                    </p>
                  )}
                </div>

                {/* Box 2: Penawaran */}
                {activeCase.quotes.length > 0 && (
                  <div className="space-y-1.5 rounded-lg border border-border p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">Penawaran</span>
                      {activeCase.isQuoteLocked && (
                        <Badge variant="outline">Terkunci</Badge>
                      )}
                    </div>
                    <div className="space-y-1">
                      {activeCase.quotes.map((q) => (
                        <div
                          key={q.id}
                          className="flex items-center justify-between gap-2"
                        >
                          <span className={q.is_chosen ? 'font-semibold' : ''}>
                            {q.is_chosen ? '✓ ' : ''}
                            {q.vendor_name}
                          </span>
                          <div className="shrink-0 text-right font-semibold tabular-nums">
                            {formatIDR(calcOrderTotal(activeCase.pr.qty, q).totalIDR)}
                            <OriginalNote amount={getOriginalTotal(activeCase.pr.qty, q)} />
                          </div>
                        </div>
                      ))}
                    </div>
                    {activeCase.quotes.length < 2 &&
                      !activeCase.pr.voided_at &&
                      activeCase.pr.approval_status !== 'approved' && (
                        <p className="text-muted-foreground">
                          Penawaran kurang dari 2 vendor memerlukan alasan saat disetujui.
                        </p>
                      )}
                    {activeCase.pr.reason_non_cheapest && (
                      <p className="text-muted-foreground">
                        Alasan non-termurah: {activeCase.pr.reason_non_cheapest}
                      </p>
                    )}
                  </div>
                )}

                {/* Box 3: Pesanan (PO) & Penerimaan (GRN) */}
                {activeCase.activePo && (
                  <div className="space-y-1.5 rounded-lg border border-border p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">
                        Pesanan {activeCase.activePo.number} · Diterima{' '}
                        {activeCase.grnQty}/{activeCase.activePo.qty_ordered}{' '}
                        {activeCase.activePo.unit}
                      </span>
                      <Badge
                        variant="outline"
                        className={statusBadgeClass(
                          activeCase.isReceiveDone ? 'Selesai' : 'Menunggu',
                        )}
                      >
                        {activeCase.isReceiveDone ? 'Selesai' : 'Menunggu'}
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">
                      {activeCase.activePo.vendor_name} · Tanggal{' '}
                      {formatDateShortID(activeCase.activePo.date)} · ETA{' '}
                      {formatDateShortID(activeCase.activePo.eta_date)} · Total{' '}
                      <b className="tabular-nums text-foreground">
                        {formatIDR(activeCase.activePo.total_amount)}
                      </b>
                      {isForeign(activeCase.activePo) &&
                        ` (${formatMoney(
                          activeCase.activePo.total_fx ?? 0,
                          currencyOf(activeCase.activePo),
                        )} · kurs ${formatRate(activeCase.activePo.fx_rate)})`}
                    </p>
                    {activeCase.activePo.closed_short && (
                      <p className="text-muted-foreground">
                        Sisa ditutup: {activeCase.activePo.close_reason}
                      </p>
                    )}
                    {activeCase.grns.length === 0 ? (
                      <p className="text-muted-foreground">
                        Belum ada penerimaan barang.
                      </p>
                    ) : (
                      <div className="space-y-1 pt-1">
                        {activeCase.grns.map((g) => (
                          <div
                            key={g.id}
                            className="flex items-center justify-between gap-2"
                          >
                            <span>
                              <b>{g.number}</b> ({formatDateShortID(g.date)}):
                              Terima {g.qty_received}, Tolak {g.qty_rejected}
                              {g.note ? ` · ${g.note}` : ''}
                            </span>
                            {!activeCase.vendorPayment &&
                              !activeCase.activePo?.closed_short && (
                                <Button
                                  type="button"
                                  variant="link"
                                  size="sm"
                                  className="h-auto p-0 text-xs text-expense-foreground"
                                  onClick={() =>
                                    openReasonDialog({
                                      kind: 'grn',
                                      id: g.id,
                                      title: `Batalkan ${g.number}?`,
                                      description:
                                        'Stok barang dikurangi kembali dan mutasi dicatat di buku stok.',
                                      submitLabel: 'Batalkan',
                                      destructive: true,
                                      placeholder: 'mis. Salah catat jumlah',
                                    })
                                  }
                                >
                                  Batalkan
                                </Button>
                              )}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {/* Box 4: Tagihan Vendor */}
                {activeCase.activePo && activeCase.vendorInvoice && (
                  <div className="space-y-1.5 rounded-lg border border-border p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">
                        Tagihan {activeCase.vendorInvoice.invoice_number}
                      </span>
                      <Badge
                        variant="outline"
                        className={statusBadgeClass(activeCase.matchStatus)}
                      >
                        {activeCase.matchStatus}
                      </Badge>
                    </div>
                    <p>
                      Ditagih:{' '}
                      <b className="tabular-nums">
                        {activeCase.vendorInvoice.qty_billed} ×{' '}
                        {invoiceBreakdown(activeCase.activePo, activeCase.vendorInvoice)}
                      </b>
                      {activeCase.invoiceDiff !== 0 && (
                        <span className="ml-2 font-semibold text-expense-foreground">
                          (Selisih{' '}
                          {fmtNetMoney(
                            activeCase.invoiceDiff,
                            currencyOf(activeCase.activePo),
                          )}
                          )
                        </span>
                      )}
                    </p>
                    {activeCase.vendorInvoice.resolution_reason && (
                      <p className="text-muted-foreground">
                        Keputusan:{' '}
                        {activeCase.vendorInvoice.resolution ===
                        'approved_variance'
                          ? 'Selisih disetujui'
                          : 'Minta revisi'}{' '}
                        — {activeCase.vendorInvoice.resolution_reason}
                      </p>
                    )}
                  </div>
                )}

                {/* Box 5: Pembayaran */}
                {activeCase.vendorPayment && (
                  <div className="space-y-1.5 rounded-lg border border-border p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">
                        Pembayaran {activeCase.vendorPayment.number}
                      </span>
                      <Badge
                        variant="outline"
                        className={statusBadgeClass('Selesai')}
                      >
                        Selesai
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">
                      {formatDateShortID(activeCase.vendorPayment.date)} ·{' '}
                      {formatPaymentMethod(
                        activeCase.vendorPayment.payment_method,
                      )}{' '}
                      ·{' '}
                      <b className="tabular-nums text-foreground">
                        {formatIDR(activeCase.vendorPayment.amount)}
                      </b>
                      {activeCase.vendorPayment.note
                        ? ` · ${activeCase.vendorPayment.note}`
                        : ''}
                    </p>
                    {activeCase.vendorPayment.fx_rate &&
                      activeCase.activePo &&
                      activeCase.vendorInvoice && (
                        <p className="text-muted-foreground">
                          Kurs bayar {formatRate(activeCase.vendorPayment.fx_rate)} (kurs
                          PO {formatRate(activeCase.activePo.fx_rate)}) ·{' '}
                          {formatFxDiff(
                            calcFxDiff(
                              activeCase.activePo,
                              activeCase.vendorInvoice,
                              activeCase.vendorPayment.amount,
                            ),
                          )}
                        </p>
                      )}
                  </div>
                )}
              </div>

              <DialogFooter className="flex-wrap gap-2 sm:justify-between">
                <div className="flex flex-wrap gap-2">
                  {!activeCase.pr.voided_at && !activeCase.activePo && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-expense-foreground hover:bg-expense-muted"
                      onClick={() =>
                        openReasonDialog({
                          kind: 'pr',
                          id: activeCase.pr.id,
                          title: `Batalkan ${activeCase.pr.number}?`,
                          description:
                            'Dokumen tidak dihapus, hanya ditandai dibatalkan dengan alasan dan nomor tidak dipakai ulang.',
                          submitLabel: 'Batalkan',
                          destructive: true,
                          placeholder: 'mis. Perubahan rencana tanam',
                        })
                      }
                    >
                      <Ban className="h-4 w-4" />
                      Batalkan PR
                    </Button>
                  )}
                  {activeCase.activePo &&
                    activeCase.grns.length === 0 &&
                    !activeCase.vendorInvoice &&
                    !activeCase.vendorPayment && (
                      <Button
                        type="button"
                        variant="ghost"
                        className="text-expense-foreground hover:bg-expense-muted"
                        onClick={() =>
                          openReasonDialog({
                            kind: 'po',
                            id: activeCase.activePo!.id,
                            title: `Batalkan ${activeCase.activePo!.number}?`,
                            description:
                              'Dokumen tidak dihapus, hanya ditandai dibatalkan dengan alasan dan nomor tidak dipakai ulang.',
                            submitLabel: 'Batalkan',
                            destructive: true,
                            placeholder: 'mis. Ganti vendor atau batal beli',
                          })
                        }
                      >
                        <Ban className="h-4 w-4" />
                        Batalkan PO
                      </Button>
                    )}
                  {activeCase.vendorPayment && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-expense-foreground hover:bg-expense-muted"
                      onClick={() =>
                        openReasonDialog({
                          kind: 'payment',
                          id: activeCase.vendorPayment!.id,
                          title: `Batalkan ${activeCase.vendorPayment!.number}?`,
                          description:
                            'Pembayaran dan transaksi pengeluaran pasangannya dibatalkan; tagihan kembali siap dibayar.',
                          submitLabel: 'Batalkan bayar',
                          destructive: true,
                          placeholder: 'mis. Salah tanggal atau metode bayar',
                        })
                      }
                    >
                      <Ban className="h-4 w-4" />
                      Batalkan bayar
                    </Button>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() =>
                      setPrintPreview({
                        kind: 'approval',
                        prId: activeCase.pr.id,
                      })
                    }
                  >
                    <Printer className="h-4 w-4" />
                    Cetak persetujuan
                  </Button>

                  {activeCase.activePo && (
                    <Button
                      type="button"
                      variant="outline"
                      onClick={() =>
                        setPrintPreview({
                          kind: 'po',
                          po: activeCase.activePo!,
                        })
                      }
                    >
                      <Printer className="h-4 w-4" />
                      Cetak PO
                    </Button>
                  )}

                  {activeCase.activePo &&
                    activeCase.vendorInvoice &&
                    activeCase.vendorPayment && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          setPrintPreview({
                            kind: 'payment',
                            po: activeCase.activePo!,
                            invoice: activeCase.vendorInvoice!,
                            payment: activeCase.vendorPayment!,
                          })
                        }
                      >
                        <Printer className="h-4 w-4" />
                        Cetak bukti bayar
                      </Button>
                    )}

                  {!activeCase.pr.voided_at && !activeCase.activePo && (
                    <Button
                      type="button"
                      variant={
                        activeCase.quotes.length > 0 ? 'outline' : 'default'
                      }
                      onClick={() => openRfqForPr(activeCase.pr.id)}
                    >
                      {activeCase.quotes.length > 0
                        ? 'Ubah penawaran'
                        : 'Buka penawaran'}
                    </Button>
                  )}

                  {!activeCase.pr.voided_at &&
                    !activeCase.activePo &&
                    activeCase.chosenQuote &&
                    activeCase.pr.approval_status === 'pending' && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          disabled={decidingPr}
                          onClick={() =>
                            void handleDecide(activeCase.pr.id, 'rejected')
                          }
                        >
                          <XCircle className="h-4 w-4" />
                          Tolak
                        </Button>
                        <Button
                          type="button"
                          disabled={decidingPr}
                          onClick={() =>
                            void handleDecide(activeCase.pr.id, 'approved')
                          }
                        >
                          <CheckCircle2 className="h-4 w-4" />
                          Setujui
                        </Button>
                      </>
                    )}

                  {!activeCase.pr.voided_at &&
                    activeCase.pr.approval_status === 'approved' &&
                    activeCase.chosenQuote &&
                    !activeCase.activePo && (
                      <Button
                        type="button"
                        onClick={() => openIssuePoModal(activeCase.pr.id)}
                      >
                        Terbitkan PO
                      </Button>
                    )}

                  {activeCase.activePo &&
                    !activeCase.isReceiveDone &&
                    activeCase.grnQty > 0 && (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() =>
                          openClosePoShortModal(activeCase.activePo!.id)
                        }
                      >
                        Tutup sisa
                      </Button>
                    )}

                  {activeCase.activePo &&
                    !activeCase.isReceiveDone &&
                    !activeCase.vendorPayment && (
                      <Button
                        type="button"
                        onClick={() => openGrnModal(activeCase.activePo!.id)}
                      >
                        Catat terima
                      </Button>
                    )}

                  {activeCase.activePo &&
                    !activeCase.vendorPayment &&
                    activeCase.grnQty > 0 &&
                    (activeCase.vendorInvoice
                      ? activeCase.vendorInvoice.resolution ===
                        'revision_requested'
                      : activeCase.isReceiveDone) && (
                      <Button
                        type="button"
                        onClick={() =>
                          openVendorInvModal(activeCase.activePo!.id)
                        }
                      >
                        Catat tagihan
                      </Button>
                    )}

                  {activeCase.activePo &&
                    activeCase.vendorInvoice &&
                    !activeCase.matchOk &&
                    !activeCase.vendorPayment && (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() =>
                            openReasonDialog({
                              kind: 'inv-rev',
                              id: activeCase.vendorInvoice!.id,
                              title: 'Minta revisi',
                              description:
                                'Tagihan vendor tetap utuh; pembayaran ditahan sampai vendor mengirim revisi.',
                              submitLabel: 'Tahan',
                              destructive: false,
                              placeholder:
                                'mis. Minta vendor perbaiki harga/jumlah pada tagihan',
                            })
                          }
                        >
                          Minta revisi
                        </Button>
                        <Button
                          type="button"
                          onClick={() =>
                            openReasonDialog({
                              kind: 'inv-allow',
                              id: activeCase.vendorInvoice!.id,
                              title: 'Setujui selisih',
                              description:
                                'Wajib alasan. Angka tagihan vendor tetap utuh dan siap dibayar.',
                              submitLabel: 'Setujui selisih',
                              destructive: false,
                              placeholder:
                                'mis. Selisih harga disetujui karena kenaikan bahan',
                            })
                          }
                        >
                          Setujui selisih
                        </Button>
                      </>
                    )}

                  {activeCase.activePo &&
                    activeCase.matchOk &&
                    !activeCase.vendorPayment && (
                      <Button
                        type="button"
                        onClick={() => openPayModal(activeCase.pr.id)}
                      >
                        Bayar
                      </Button>
                    )}

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setCasePrId(null)}
                  >
                    Tutup
                  </Button>
                </div>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Pratinjau & Cetak PO / Persetujuan / Bukti Pembayaran */}
      <Dialog
        open={Boolean(printPreview)}
        onOpenChange={(o) => {
          if (!o) setPrintPreview(null)
        }}
      >
        <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
          {printPreview?.kind === 'po' && (
            <>
              <DialogHeader>
                <DialogTitle>Pesanan {printPreview.po.number}</DialogTitle>
                <DialogDescription>
                  {printPreview.po.vendor_name} ·{' '}
                  {formatDateShortID(printPreview.po.date)}
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-lg border border-border bg-muted/40 p-3">
                <PurchaseOrderPaper
                  profile={activeWorkspace}
                  po={printPreview.po}
                  vendorCity={formatVendorPlace(
                    vendors.find((v) => v.id === printPreview.po.vendor_id),
                  )}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPrintPreview(null)}
                >
                  Tutup
                </Button>
                <Button type="button" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  Cetak
                </Button>
              </DialogFooter>
            </>
          )}

          {printPreview?.kind === 'payment' && (
            <>
              <DialogHeader>
                <DialogTitle>Pembayaran {printPreview.payment.number}</DialogTitle>
                <DialogDescription>
                  {printPreview.po.vendor_name} ·{' '}
                  {formatDateShortID(printPreview.payment.date)}
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-lg border border-border bg-muted/40 p-3">
                {paymentPaper}
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPrintPreview(null)}
                >
                  Tutup
                </Button>
                <Button type="button" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  Cetak
                </Button>
              </DialogFooter>
            </>
          )}

          {printPreview?.kind === 'approval' && previewApprovalCase && (
            <>
              <DialogHeader>
                <DialogTitle>
                  Persetujuan {previewApprovalCase.pr.number}
                </DialogTitle>
                <DialogDescription>
                  {previewApprovalCase.pr.requester} →{' '}
                  {previewApprovalCase.pr.approver}
                </DialogDescription>
              </DialogHeader>
              <div className="rounded-lg border border-border bg-muted/40 p-3">
                <ApprovalSheetPaper
                  profile={activeWorkspace}
                  pr={previewApprovalCase.pr}
                  chosenQuote={previewApprovalCase.chosenQuote}
                />
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setPrintPreview(null)}
                >
                  Tutup
                </Button>
                <Button type="button" onClick={() => window.print()}>
                  <Printer className="h-4 w-4" />
                  Cetak
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Catat Penerimaan (GRN) */}
      <Dialog
        open={Boolean(grnContext)}
        onOpenChange={(o) => {
          if (!o) setGrnPoId(null)
        }}
      >
        <DialogContent className="max-w-md">
          {grnContext && (
            <>
              <DialogHeader>
                <DialogTitle>Catat Penerimaan</DialogTitle>
                <DialogDescription>
                  {grnContext.po.number} · {grnContext.po.vendor_name}
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSaveGrn} className="space-y-3">
                <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Barang</span>
                    <span className="font-semibold">
                      {grnContext.po.item_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      Diterima / Pesan
                    </span>
                    <span className="font-semibold tabular-nums">
                      {grnContext.received} / {grnContext.po.qty_ordered}{' '}
                      {grnContext.po.unit} (Sisa {grnContext.remaining})
                    </span>
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="grn-recv">Diterima baik</Label>
                    <Input
                      id="grn-recv"
                      type="text"
                      inputMode="decimal"
                      value={grnRecvRaw}
                      onChange={(e) => {
                        setGrnRecvRaw(e.target.value)
                        if (grnErr) setGrnErr(null)
                      }}
                      className="tabular-nums"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="grn-rej">Ditolak</Label>
                    <Input
                      id="grn-rej"
                      type="text"
                      inputMode="decimal"
                      value={grnRejRaw}
                      onChange={(e) => {
                        setGrnRejRaw(e.target.value)
                        if (grnErr) setGrnErr(null)
                      }}
                      className="tabular-nums"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="grn-date">Tanggal terima</Label>
                  <Input
                    id="grn-date"
                    type="date"
                    required
                    value={grnDate}
                    onChange={(e) => {
                      setGrnDate(e.target.value)
                      if (grnErr) setGrnErr(null)
                    }}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="grn-note">Catatan</Label>
                  <Input
                    id="grn-note"
                    value={grnNote}
                    onChange={(e) => setGrnNote(e.target.value)}
                    placeholder="Kondisi barang saat tiba"
                  />
                </div>
                {grnErr && (
                  <p className="text-xs font-medium text-expense-foreground">
                    {grnErr}
                  </p>
                )}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setGrnPoId(null)}
                    disabled={savingGrn}
                  >
                    Batal
                  </Button>
                  <Button type="submit" disabled={savingGrn}>
                    {savingGrn && <Loader2 className="h-4 w-4 animate-spin" />}
                    Simpan
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Catat Tagihan Vendor (Kosong saat dibuka) */}
      <Dialog
        open={Boolean(vinvContext)}
        onOpenChange={(o) => {
          if (!o) setVinvPoId(null)
        }}
      >
        <DialogContent className="max-w-md">
          {vinvContext && (
            <>
              <DialogHeader>
                <DialogTitle>Catat Tagihan Vendor</DialogTitle>
                <DialogDescription>
                  {vinvContext.po.number} · Diterima {vinvContext.grnQty}{' '}
                  {vinvContext.po.unit}
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handleSaveVendorInvoice} className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="vi-no">Nomor tagihan</Label>
                    <Input
                      id="vi-no"
                      value={vinvNo}
                      onChange={(e) => {
                        setVinvNo(e.target.value)
                        if (vinvErr) setVinvErr(null)
                      }}
                      placeholder="Salin dari kertas vendor"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="vi-date">Tanggal tagihan</Label>
                    <Input
                      id="vi-date"
                      type="date"
                      required
                      value={vinvDate}
                      onChange={(e) => {
                        setVinvDate(e.target.value)
                        if (vinvErr) setVinvErr(null)
                      }}
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="vi-qty">Jumlah ditagih</Label>
                    <Input
                      id="vi-qty"
                      type="text"
                      inputMode="decimal"
                      value={vinvQtyRaw}
                      onChange={(e) => {
                        setVinvQtyRaw(e.target.value)
                        if (vinvErr) setVinvErr(null)
                      }}
                      placeholder="Isi jumlah"
                      className="tabular-nums"
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="vi-price">Harga satuan ({currencyLabel(vinvContext.currency)})</Label>
                    <Input
                      id="vi-price"
                      type="text"
                      inputMode="decimal"
                      value={vinvPriceRaw}
                      onChange={(e) => {
                        setVinvPriceRaw(moneyDraft(e.target.value, vinvContext.currency))
                        if (vinvErr) setVinvErr(null)
                      }}
                      placeholder="Isi harga"
                      className="tabular-nums"
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="vi-ship">Ongkir ditagih ({currencyLabel(vinvContext.currency)})</Label>
                  <Input
                    id="vi-ship"
                    type="text"
                    inputMode="decimal"
                    value={vinvShipRaw}
                    onChange={(e) => {
                      setVinvShipRaw(moneyDraft(e.target.value, vinvContext.currency))
                      if (vinvErr) setVinvErr(null)
                    }}
                    placeholder="0"
                    className="tabular-nums"
                  />
                </div>
                <div className="space-y-1 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">
                      Diterima ({vinvContext.grnQty} ×{' '}
                      {formatMoney(
                        originalPrice(vinvContext.po).unitPrice,
                        vinvContext.currency,
                      )}
                      )
                    </span>
                    <span className="font-semibold tabular-nums">
                      {formatMoney(vinvContext.expected.goods, vinvContext.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Ongkir di PO</span>
                    <span className="font-semibold tabular-nums">
                      {formatMoney(vinvContext.expected.shipping, vinvContext.currency)}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Ditagih</span>
                    <span className="font-semibold tabular-nums">
                      {vinvContext.billedTotal !== null
                        ? formatMoney(vinvContext.billedTotal, vinvContext.currency)
                        : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Selisih</span>
                    <span
                      className={`font-bold tabular-nums ${
                        vinvContext.diff === null
                          ? ''
                          : vinvContext.diff === 0
                            ? 'text-income-foreground'
                            : 'text-expense-foreground'
                      }`}
                    >
                      {vinvContext.diff === null
                        ? '—'
                        : fmtNetMoney(vinvContext.diff, vinvContext.currency)}
                    </span>
                  </div>
                </div>
                {vinvErr && (
                  <p className="text-xs font-medium text-expense-foreground">
                    {vinvErr}
                  </p>
                )}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setVinvPoId(null)}
                    disabled={savingVinv}
                  >
                    Batal
                  </Button>
                  <Button type="submit" disabled={savingVinv}>
                    {savingVinv && <Loader2 className="h-4 w-4 animate-spin" />}
                    Simpan
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Bayar Tagihan Vendor */}
      <Dialog
        open={Boolean(payContext)}
        onOpenChange={(o) => {
          if (!o) setPayPrId(null)
        }}
      >
        <DialogContent className="max-w-md">
          {payContext && (
            <>
              <DialogHeader>
                <DialogTitle>Bayar Tagihan</DialogTitle>
                <DialogDescription>
                  {payContext.po.number} · {payContext.inv.invoice_number}
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handlePaySubmit} className="space-y-3">
                <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Vendor</span>
                    <span className="font-semibold">
                      {payContext.po.vendor_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Barang</span>
                    <span className="font-semibold">
                      {payContext.inv.qty_billed} {payContext.po.unit}{' '}
                      {payContext.po.item_name}
                    </span>
                  </div>
                  <div className="flex justify-between gap-2">
                    <span className="text-muted-foreground">Kategori</span>
                    <span className="font-semibold">
                      {payContext.categoryName}
                    </span>
                  </div>
                  {isForeign(payContext.po) && (
                    <>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground">Tagihan</span>
                        <span className="font-semibold tabular-nums">
                          {formatMoney(
                            payContext.inv.total_fx ?? 0,
                            currencyOf(payContext.po),
                          )}
                        </span>
                      </div>
                      <div className="flex justify-between gap-2">
                        <span className="text-muted-foreground">
                          Nilai pada kurs PO ({formatRate(payContext.po.fx_rate)})
                        </span>
                        <span className="font-semibold tabular-nums">
                          {formatIDR(payContext.info.payableAmount)}
                        </span>
                      </div>
                    </>
                  )}
                  <div className="flex justify-between gap-2 pt-1 text-sm font-bold">
                    <span>Jumlah bayar</span>
                    <span className="tabular-nums text-expense-foreground">
                      {payPreview ? `−${formatIDR(payPreview.amount)}` : 'Isi kurs dulu'}
                    </span>
                  </div>
                  {isForeign(payContext.po) && payPreview && (
                    <p
                      className={`text-right font-semibold ${
                        payPreview.fxDiff > 0
                          ? 'text-expense-foreground'
                          : payPreview.fxDiff < 0
                            ? 'text-income-foreground'
                            : 'text-muted-foreground'
                      }`}
                    >
                      {formatFxDiff(payPreview.fxDiff)}
                    </p>
                  )}
                </div>
                {isForeign(payContext.po) && (
                  <div className="space-y-1.5">
                    <Label htmlFor="pay-rate">
                      Kurs saat bayar (Rp per 1 {payContext.po.currency})
                    </Label>
                    <Input
                      id="pay-rate"
                      type="text"
                      inputMode="decimal"
                      value={payRateRaw}
                      onChange={(e) => {
                        setPayRateRaw(rateDraft(e.target.value, currencyOf(payContext.po)))
                        if (payErr) setPayErr(null)
                      }}
                      placeholder="Salin dari bukti transfer bank"
                      className="tabular-nums"
                    />
                    <p className="text-[11px] text-muted-foreground">
                      Biaya admin bank tidak termasuk; catat terpisah di Transaksi.
                    </p>
                  </div>
                )}
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pay-method">Metode bayar</Label>
                    <Select
                      value={payMethod}
                      onValueChange={(v) => setPayMethod(v as PaymentMethod)}
                    >
                      <SelectTrigger id="pay-method">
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
                  <div className="space-y-1.5">
                    <Label htmlFor="pay-date">Tanggal bayar</Label>
                    <Input
                      id="pay-date"
                      type="date"
                      required
                      value={payDate}
                      onChange={(e) => {
                        setPayDate(e.target.value)
                        if (payErr) setPayErr(null)
                      }}
                    />
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="pay-note">Catatan (opsional)</Label>
                  <Input
                    id="pay-note"
                    value={payNote}
                    onChange={(e) => setPayNote(e.target.value)}
                    placeholder="No. referensi transfer atau keterangan"
                  />
                </div>
                {payErr && (
                  <p className="text-xs font-medium text-expense-foreground">
                    {payErr}
                  </p>
                )}
                <DialogFooter>
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPayPrId(null)}
                    disabled={paying}
                  >
                    Batal
                  </Button>
                  <Button type="submit" disabled={paying}>
                    {paying && <Loader2 className="h-4 w-4 animate-spin" />}
                    Bayar Sekarang
                  </Button>
                </DialogFooter>
              </form>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Alasan (Batalkan PR/PO/GRN/Bayar, Tutup Sisa, Minta Revisi, Setujui Selisih) */}
      <Dialog
        open={Boolean(reasonTarget)}
        onOpenChange={(o) => {
          if (!o) setReasonTarget(null)
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{reasonTarget?.title}</DialogTitle>
            <DialogDescription>{reasonTarget?.description}</DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmReason} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="proc-reason-text">Alasan</Label>
              <Textarea
                id="proc-reason-text"
                rows={2}
                value={reasonText}
                onChange={(e) => {
                  setReasonText(e.target.value)
                  if (reasonErr) setReasonErr(null)
                }}
                placeholder={reasonTarget?.placeholder}
              />
              {reasonErr && (
                <p className="text-xs font-medium text-expense-foreground">
                  {reasonErr}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setReasonTarget(null)}
                disabled={submittingReason}
              >
                Tutup
              </Button>
              <Button
                type="submit"
                variant={reasonTarget?.destructive ? 'destructive' : 'default'}
                disabled={submittingReason}
              >
                {submittingReason && (
                  <Loader2 className="h-4 w-4 animate-spin" />
                )}
                {reasonTarget?.submitLabel ?? 'Simpan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Portal cetak PO / Persetujuan / Bukti Pembayaran di luar DialogContent */}
      {printPreview &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="print-only-sheet" aria-hidden="true">
            {printPreview.kind === 'po' ? (
              <PurchaseOrderPaper
                profile={activeWorkspace}
                po={printPreview.po}
                vendorCity={formatVendorPlace(
                  vendors.find((v) => v.id === printPreview.po.vendor_id),
                )}
              />
            ) : printPreview.kind === 'payment' ? (
              paymentPaper
            ) : (
              previewApprovalCase && (
                <ApprovalSheetPaper
                  profile={activeWorkspace}
                  pr={previewApprovalCase.pr}
                  chosenQuote={previewApprovalCase.chosenQuote}
                />
              )
            )}
          </div>,
          document.body,
        )}
    </div>
  )
}
