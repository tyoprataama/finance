import { useMemo, useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import {
  Ban,
  CheckCircle2,
  Loader2,
  Plus,
  Printer,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { useProcurement } from '@/hooks/useProcurement'
import type {
  ProcurementStage,
  PurchaseOrder,
  PurchaseRequest,
  QuoteDraftRow,
} from '@/types'
import {
  fmtNet,
  formatDateShortID,
  formatIDR,
  formatNominalDraft,
  groupThousands,
  parseNominalInput,
  shiftDateISO,
  todayISO,
} from '@/utils/format'
import { parseQtyInput } from '@/utils/receipt'
import {
  buildQuoteComparisonRows,
  buildStageRows,
  calcQuoteTotal,
  countTabNeedsAction,
  evaluateQuoteRow,
  getMinQuoteTotal,
  getProcurementCase,
  hasChosenQuoteChanged,
  needsAction,
  nextPoNumber,
  validateQuoteSelection,
  type StageActionKind,
  type StageStatus,
} from '@/utils/procurement'
import {
  ApprovalSheetPaper,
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

interface RfqDraft {
  pr: PurchaseRequest
  rows: Array<
    QuoteDraftRow & {
      priceRaw: string
      shipRaw: string
    }
  >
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
  const { activeWorkspace, isBusiness } = useFinanceData()
  const {
    vendors,
    items,
    vendorPrices,
    prs,
    quotes,
    pos,
    loading,
    error,
    reload,
    createPr,
    saveQuotes,
    decidePr,
    issuePo,
    voidPr,
    voidPo,
  } = useProcurement(activeWorkspace?.id, isBusiness)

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

  // Modal Batalkan (PR atau PO) wajib alasan
  const [voidTarget, setVoidTarget] = useState<{
    kind: 'pr' | 'po'
    id: string
    label: string
  } | null>(null)
  const [voidReason, setVoidReason] = useState('')
  const [voidErr, setVoidErr] = useState<string | null>(null)
  const [voiding, setVoiding] = useState(false)

  // Modal Pratinjau Cetak (PO atau Lembar Persetujuan)
  const [printPreview, setPrintPreview] = useState<
    | { kind: 'po'; po: PurchaseOrder }
    | { kind: 'approval'; prId: string }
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
    () => buildStageRows(prs, quotes, pos, items),
    [prs, quotes, pos, items],
  )

  const activeCase = useMemo(() => {
    if (!casePrId) return null
    const pr = prs.find((p) => p.id === casePrId)
    if (!pr) return null
    return getProcurementCase(pr, quotes, pos)
  }, [casePrId, prs, quotes, pos])

  const poCase = useMemo(() => {
    if (!poTargetPrId) return null
    const pr = prs.find((p) => p.id === poTargetPrId)
    if (!pr) return null
    return getProcurementCase(pr, quotes, pos)
  }, [poTargetPrId, prs, quotes, pos])

  const previewApprovalCase = useMemo(() => {
    if (printPreview?.kind !== 'approval') return null
    const pr = prs.find((p) => p.id === printPreview.prId)
    if (!pr) return null
    return getProcurementCase(pr, quotes, pos)
  }, [printPreview, prs, quotes, pos])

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
        ? calcQuoteTotal(rfqDraft.pr.qty, chosen.unit_price, chosen.shipping)
        : null
    const needsReason =
      minTotal !== null && chosenTotal !== null && chosenTotal > minTotal
    return { minTotal, chosenTotal, needsReason }
  }, [rfqDraft])

  function openNewPr() {
    const today = todayISO()
    setPrItemId(activeItems[0]?.id ?? '')
    setPrQtyRaw('10')
    setPrDate(today)
    setPrNeedDate(shiftDateISO(today, 5))
    setPrRequester('')
    setPrApprover('')
    setPrNote('')
    setPrErr(null)
    setPrOpen(true)
  }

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
        priceRaw:
          r.unit_price != null && r.unit_price > 0
            ? groupThousands(String(Math.round(r.unit_price)))
            : '',
        shipRaw:
          r.unit_price != null && r.unit_price > 0
            ? groupThousands(String(Math.round(r.shipping)))
            : '',
      })),
    })
    setRfqReason(pr.reason_non_cheapest ?? '')
    setRfqErr(null)
  }

  function updateRfqRowPrice(idx: number, raw: string) {
    if (!rfqDraft) return
    const formatted = formatNominalDraft(raw)
    const parsed = formatted.trim()
      ? parseNominalInput(formatted, false)
      : { valid: false, value: 0, error: null }
    setRfqDraft({
      ...rfqDraft,
      rows: rfqDraft.rows.map((r, i) => {
        if (i !== idx) return r
        const nextPrice = parsed.valid ? parsed.value : null
        return {
          ...r,
          priceRaw: formatted,
          unit_price: nextPrice,
          is_modified:
            r.orig_price !== null && nextPrice !== null && nextPrice !== r.orig_price,
          is_chosen: nextPrice ? r.is_chosen : false,
        }
      }),
    })
    if (rfqErr) setRfqErr(null)
  }

  function updateRfqRowShip(idx: number, raw: string) {
    if (!rfqDraft) return
    const formatted = formatNominalDraft(raw)
    const parsed = formatted.trim()
      ? parseNominalInput(formatted, true)
      : { valid: true, value: 0, error: null }
    setRfqDraft({
      ...rfqDraft,
      rows: rfqDraft.rows.map((r, i) =>
        i === idx
          ? {
              ...r,
              shipRaw: formatted,
              shipping: parsed.valid ? parsed.value : 0,
            }
          : r,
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
        const p = parseNominalInput(r.priceRaw, false)
        if (!p.valid) {
          setRfqErr(`${r.vendor_name}: ${p.error ?? 'Harga tidak valid.'}`)
          return
        }
      }
      if (r.shipRaw.trim()) {
        const s = parseNominalInput(r.shipRaw, true)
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
    const changed = hasChosenQuoteChanged(rfqDraft.pr.qty, prevChosen, nextChosen)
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

  async function handleConfirmVoid(e: FormEvent) {
    e.preventDefault()
    if (!voidTarget) return
    const clean = voidReason.trim()
    if (!clean) {
      setVoidErr('Alasan pembatalan wajib diisi.')
      return
    }
    setVoiding(true)
    const err =
      voidTarget.kind === 'po'
        ? await voidPo(voidTarget.id, clean)
        : await voidPr(voidTarget.id, clean)
    setVoiding(false)
    if (err) {
      setVoidErr(err)
      return
    }
    const lbl = voidTarget.label
    setVoidTarget(null)
    setCasePrId(null)
    toast.success(`${lbl} dibatalkan.`)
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
    setCasePrId(prId)
  }

  if (loading) return <ProcurementSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />

  const tabMeta: Array<{ id: ProcurementStage; num: string; label: string }> = [
    { id: 1, num: '1', label: 'Permintaan' },
    { id: 2, num: '2', label: 'Penawaran' },
    { id: 3, num: '3', label: 'Pesanan' },
  ]

  const currentRowsAll = stages[tab]
  const currentRows =
    filter === 'action' ? currentRowsAll.filter(needsAction) : currentRowsAll

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-[22px] font-bold tracking-tight md:block">
          Pengadaan
        </h1>
        <Button type="button" onClick={openNewPr}>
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

      {/* 3 Tab Bernomor Fase 3 + Badge Perlu Tindakan */}
      <div
        role="tablist"
        aria-label="Tahap pengadaan"
        className="grid grid-cols-3 gap-2"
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
              className={`grid h-auto grid-cols-[auto_1fr] items-center justify-normal gap-x-2 gap-y-1.5 px-2.5 py-2 text-left sm:flex sm:items-center sm:justify-between sm:gap-2 sm:px-3 sm:py-2.5 ${
                active ? 'border-primary ring-1 ring-primary' : 'bg-card'
              }`}
            >
              <span
                className={`col-start-1 row-start-1 grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-bold ${
                  active
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground'
                }`}
              >
                {t.num}
              </span>
              <span className="col-span-2 row-start-2 text-xs font-semibold leading-tight sm:min-w-0 sm:flex-1 sm:truncate sm:text-sm">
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
                            <span className="font-bold tabular-nums text-foreground">
                              {r.total > 0 ? formatIDR(r.total) : '—'}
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
                            <span className="font-bold tabular-nums text-foreground">
                              {formatIDR(r.total)}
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
                          <TableHead>Ongkir (Rp)</TableHead>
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
                                <Input
                                  type="text"
                                  inputMode="decimal"
                                  value={r.priceRaw}
                                  onChange={(e) =>
                                    updateRfqRowPrice(idx, e.target.value)
                                  }
                                  placeholder="Kosong"
                                  className="w-28 tabular-nums"
                                  aria-label={`Harga ${r.vendor_name}`}
                                />
                              </TableCell>
                              <TableCell className="text-right whitespace-nowrap tabular-nums">
                                {rfqDraft.pr.qty} {rfqDraft.pr.unit}
                              </TableCell>
                              <TableCell>
                                <Input
                                  type="text"
                                  inputMode="decimal"
                                  value={r.shipRaw}
                                  onChange={(e) =>
                                    updateRfqRowShip(idx, e.target.value)
                                  }
                                  placeholder="0"
                                  className="w-24 tabular-nums"
                                  aria-label={`Ongkir ${r.vendor_name}`}
                                />
                              </TableCell>
                              <TableCell className="text-right font-semibold tabular-nums">
                                <div>
                                  {m.total !== null ? formatIDR(m.total) : '—'}
                                </div>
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
                                <Badge variant="outline">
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
                              <Badge variant="outline">{r.payment_term}</Badge>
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
                              </Label>
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={r.priceRaw}
                                onChange={(e) =>
                                  updateRfqRowPrice(idx, e.target.value)
                                }
                                placeholder="Kosong"
                                className="tabular-nums"
                              />
                            </div>
                            <div className="space-y-1">
                              <Label className="text-[11px] text-muted-foreground">
                                Ongkir (Rp)
                              </Label>
                              <Input
                                type="text"
                                inputMode="decimal"
                                value={r.shipRaw}
                                onChange={(e) =>
                                  updateRfqRowShip(idx, e.target.value)
                                }
                                placeholder="0"
                                className="tabular-nums"
                              />
                            </div>
                          </div>
                          <div className="flex justify-between text-xs text-muted-foreground">
                            <span>
                              Total:{' '}
                              <b className="tabular-nums text-foreground">
                                {m.total !== null ? formatIDR(m.total) : '—'}
                              </b>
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
                    <span className="font-bold tabular-nums">
                      {poCase.chosenQuote
                        ? formatIDR(
                            calcQuoteTotal(
                              poCase.pr.qty,
                              poCase.chosenQuote.unit_price,
                              poCase.chosenQuote.shipping,
                            ),
                          )
                        : '—'}
                    </span>
                  </div>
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
                {/* Timeline 3 tahap aktif Fase 3 */}
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  {(['Permintaan', 'Penawaran', 'Pesanan'] as const).map(
                    (step, i) => {
                      const stageIdx = activeCase.activePo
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
                    },
                  )}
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
                          <span className="font-semibold tabular-nums">
                            {formatIDR(
                              calcQuoteTotal(
                                activeCase.pr.qty,
                                q.unit_price,
                                q.shipping,
                              ),
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                    {activeCase.pr.reason_non_cheapest && (
                      <p className="text-muted-foreground">
                        Alasan non-termurah: {activeCase.pr.reason_non_cheapest}
                      </p>
                    )}
                  </div>
                )}

                {/* Box 3: Pesanan (PO) */}
                {activeCase.activePo && (
                  <div className="space-y-1.5 rounded-lg border border-border p-3 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-sm">
                        Pesanan {activeCase.activePo.number}
                      </span>
                      <Badge
                        variant="outline"
                        className={statusBadgeClass('Selesai')}
                      >
                        Terbit
                      </Badge>
                    </div>
                    <p className="text-muted-foreground">
                      {activeCase.activePo.vendor_name} · Tanggal{' '}
                      {formatDateShortID(activeCase.activePo.date)} · ETA{' '}
                      {formatDateShortID(activeCase.activePo.eta_date)} · Total{' '}
                      <b className="tabular-nums text-foreground">
                        {formatIDR(activeCase.activePo.total_amount)}
                      </b>
                    </p>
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
                      onClick={() => {
                        setVoidReason('')
                        setVoidErr(null)
                        setVoidTarget({
                          kind: 'pr',
                          id: activeCase.pr.id,
                          label: activeCase.pr.number,
                        })
                      }}
                    >
                      <Ban className="h-4 w-4" />
                      Batalkan PR
                    </Button>
                  )}
                  {activeCase.activePo && (
                    <Button
                      type="button"
                      variant="ghost"
                      className="text-expense-foreground hover:bg-expense-muted"
                      onClick={() => {
                        setVoidReason('')
                        setVoidErr(null)
                        setVoidTarget({
                          kind: 'po',
                          id: activeCase.activePo!.id,
                          label: activeCase.activePo!.number,
                        })
                      }}
                    >
                      <Ban className="h-4 w-4" />
                      Batalkan PO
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

      {/* Dialog Pratinjau & Cetak PO / Persetujuan */}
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
                  vendorCity={
                    vendors.find((v) => v.id === printPreview.po.vendor_id)?.city
                  }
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

      {/* Dialog Pembatalan PR / PO wajib alasan */}
      <Dialog
        open={Boolean(voidTarget)}
        onOpenChange={(o) => {
          if (!o) setVoidTarget(null)
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Batalkan {voidTarget?.label}?</DialogTitle>
            <DialogDescription>
              Dokumen tidak dihapus, hanya ditandai dibatalkan dengan alasan dan
              nomor tidak dipakai ulang.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleConfirmVoid} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="void-proc-reason">Alasan pembatalan</Label>
              <Textarea
                id="void-proc-reason"
                rows={2}
                value={voidReason}
                onChange={(e) => {
                  setVoidReason(e.target.value)
                  if (voidErr) setVoidErr(null)
                }}
                placeholder="mis. Perubahan rencana tanam"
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
                Batalkan
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Portal cetak PO / Persetujuan di luar DialogContent */}
      {printPreview &&
        typeof document !== 'undefined' &&
        createPortal(
          <div className="print-only-sheet" aria-hidden="true">
            {printPreview.kind === 'po' ? (
              <PurchaseOrderPaper
                profile={activeWorkspace}
                po={printPreview.po}
                vendorCity={
                  vendors.find((v) => v.id === printPreview.po.vendor_id)?.city
                }
              />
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
