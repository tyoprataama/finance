import { useMemo, useState, type FormEvent } from 'react'
import { ChevronDown, Loader2, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { useProcurement } from '@/hooks/useProcurement'
import type { Currency, Vendor, VendorPrice, VendorPriceHistoryEntry } from '@/types'
import {
  formatDateShortID,
  formatIDR,
  todayISO,
} from '@/utils/format'
import { formatVendorPlace, validateVendorInput } from '@/utils/procurement'
import {
  CURRENCIES,
  DEFAULT_COUNTRY,
  buildPriceFields,
  currencyLabel,
  currencyOf,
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
  type PriceFields,
} from '@/utils/currency'
import { DetailList } from '@/components/DetailList'
import { VendorsSkeleton } from '@/components/PageSkeletons'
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

const PAYMENT_TERMS = ['COD', 'Net 7', 'Net 14', 'Net 30'] as const

function unitPriceText(row: PriceFields): string {
  const { currency, unitPrice } = originalPrice(row)
  return formatMoney(unitPrice, currency)
}

function shippingText(row: PriceFields): string {
  const { currency, shipping } = originalPrice(row)
  return formatMoney(shipping, currency)
}

/** Riwayat harga, terbaru di atas; tertutup dulu supaya formulir tetap ringkas. */
function PriceHistory({ history }: { history: VendorPriceHistoryEntry[] }) {
  if (history.length === 0) return null
  return (
    <details className="group rounded-lg border border-border">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-lg px-3 text-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        Riwayat harga ({history.length})
        <ChevronDown
          className="h-4 w-4 text-muted-foreground transition-transform group-open:rotate-180"
          aria-hidden="true"
        />
      </summary>
      <ul className="max-h-44 divide-y divide-border overflow-y-auto border-t border-border px-3">
        {[...history].reverse().map((h, i) => (
          <li key={i} className="flex items-start justify-between gap-4 py-2 text-sm tabular-nums">
            <div>
              {formatDateShortID(h.effective_date)}
              {isForeign(h) && (
                <p className="text-xs text-muted-foreground">Kurs {formatRate(h.fx_rate)}</p>
              )}
            </div>
            <div className="text-right">
              {unitPriceText(h)}
              {isForeign(h) && (
                <p className="text-xs text-muted-foreground">{formatIDR(h.unit_price)}</p>
              )}
            </div>
          </li>
        ))}
      </ul>
    </details>
  )
}

export default function VendorsPage() {
  const { activeWorkspace, isBusiness } = useFinanceData()
  const {
    vendors,
    items,
    vendorPrices,
    fxSchemaMissing,
    loading,
    error,
    reload,
    createVendor,
    updateVendor,
    archiveVendor,
    restoreVendor,
    upsertVendorPrice,
  } = useProcurement(activeWorkspace?.id, isBusiness)

  const [showArchived, setShowArchived] = useState(false)

  // Modal Tambah / Ubah Vendor
  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Vendor | null>(null)
  const [vName, setVName] = useState('')
  const [vSpec, setVSpec] = useState('')
  const [vCity, setVCity] = useState('')
  const [vCountry, setVCountry] = useState(DEFAULT_COUNTRY)
  const [vCurrency, setVCurrency] = useState<Currency>('IDR')
  const [vPhone, setVPhone] = useState('')
  const [vTerm, setVTerm] = useState('Net 14')
  const [vErr, setVErr] = useState<string | null>(null)
  const [savingVendor, setSavingVendor] = useState(false)
  const [archiveTarget, setArchiveTarget] = useState<Vendor | null>(null)

  // Modal Detail & Daftar Harga Vendor
  const [detailVendorId, setDetailVendorId] = useState<string | null>(null)
  const detailVendor = useMemo(
    () => vendors.find((v) => v.id === detailVendorId) ?? null,
    [vendors, detailVendorId],
  )

  // Modal Tambah / Ubah Harga Vendor
  const [priceOpen, setPriceOpen] = useState(false)
  const [editingPrice, setEditingPrice] = useState<VendorPrice | null>(null)
  const [vpItemId, setVpItemId] = useState('')
  const [vpPriceRaw, setVpPriceRaw] = useState('')
  const [vpShipRaw, setVpShipRaw] = useState('0')
  const [vpRateRaw, setVpRateRaw] = useState('')
  const [vpLeadDays, setVpLeadDays] = useState('2')
  const [vpDate, setVpDate] = useState(todayISO())
  const [vpErr, setVpErr] = useState<string | null>(null)
  const [savingPrice, setSavingPrice] = useState(false)

  const visibleVendors = useMemo(
    () => vendors.filter((v) => showArchived || !v.archived_at),
    [vendors, showArchived],
  )

  const activeItems = useMemo(
    () => items.filter((it) => !it.archived_at),
    [items],
  )

  const priceCountByVendor = useMemo(() => {
    const map = new Map<string, number>()
    for (const vp of vendorPrices) {
      map.set(vp.vendor_id, (map.get(vp.vendor_id) ?? 0) + 1)
    }
    return map
  }, [vendorPrices])

  const priceCurrency = currencyOf(detailVendor)
  const priceIsForeign = isForeign(detailVendor)

  const vpPreview = useMemo(() => {
    const price = parseMoneyInput(vpPriceRaw, priceCurrency)
    const rate = parseRateInput(vpRateRaw)
    if (priceCurrency === 'IDR' || !price.valid || !rate.valid) return null
    return buildPriceFields(priceCurrency, price.value, 0, rate.value).unit_price
  }, [vpPriceRaw, vpRateRaw, priceCurrency])

  const detailPrices = useMemo(() => {
    if (!detailVendor) return []
    const itemMap = new Map(items.map((it) => [it.id, it]))
    return vendorPrices
      .filter((vp) => vp.vendor_id === detailVendor.id)
      .map((vp) => ({ vp, item: itemMap.get(vp.item_id) }))
  }, [detailVendor, vendorPrices, items])

  function openNewVendor() {
    setEditing(null)
    setVName('')
    setVSpec('')
    setVCity('')
    setVCountry(DEFAULT_COUNTRY)
    setVCurrency('IDR')
    setVPhone('')
    setVTerm('Net 14')
    setVErr(null)
    setFormOpen(true)
  }

  function openEditVendor(v: Vendor) {
    setEditing(v)
    setVName(v.name)
    setVSpec(v.specialty ?? '')
    setVCity(v.city ?? '')
    setVCountry(v.country || DEFAULT_COUNTRY)
    setVCurrency(currencyOf(v))
    setVPhone(v.phone ?? '')
    setVTerm(v.payment_term || 'Net 14')
    setVErr(null)
    setFormOpen(true)
  }

  async function handleSaveVendor(e: FormEvent) {
    e.preventDefault()
    setVErr(null)
    const check = validateVendorInput({
      workspaceId: activeWorkspace?.id ?? '',
      editingVendorId: editing?.id ?? null,
      name: vName,
      phone: vPhone,
      vendors,
    })
    if (!check.valid) {
      setVErr(check.error ?? 'Data vendor tidak valid.')
      return
    }
    setSavingVendor(true)
    const payload = {
      name: check.cleanName,
      specialty: vSpec.trim() || null,
      city: vCity.trim() || null,
      country: vCountry.trim() || DEFAULT_COUNTRY,
      currency: vCurrency,
      phone: check.cleanPhone,
      payment_term: vTerm,
    }
    const err = editing
      ? await updateVendor(editing.id, payload)
      : await createVendor(payload)
    setSavingVendor(false)
    if (err) {
      setVErr(err)
      return
    }
    setFormOpen(false)
    toast.success(editing ? 'Vendor diperbarui.' : 'Vendor ditambahkan.')
  }

  async function handleConfirmArchive() {
    if (!archiveTarget) return
    const err = await archiveVendor(archiveTarget.id)
    setArchiveTarget(null)
    if (err) {
      toast.error(err)
      return
    }
    setFormOpen(false)
    toast.success('Vendor diarsipkan.')
  }

  async function handleRestore(v: Vendor) {
    const err = await restoreVendor(v.id)
    if (err) toast.error(err)
    else toast.success('Vendor dipulihkan.')
  }

  function openPriceModal(existing: VendorPrice | null) {
    setEditingPrice(existing)
    if (existing) {
      // Harga lama dalam mata uang lain tidak diisikan: angkanya tidak berlaku lagi
      const same = currencyOf(existing) === priceCurrency
      const old = originalPrice(existing)
      setVpItemId(existing.item_id)
      setVpPriceRaw(same ? moneyToInput(old.unitPrice, old.currency) : '')
      setVpShipRaw(same ? moneyToInput(old.shipping, old.currency) : '0')
      setVpRateRaw(same ? rateToInput(existing.fx_rate) : '')
      setVpLeadDays(String(existing.lead_days || 2))
      setVpDate(todayISO())
    } else {
      setVpItemId(activeItems[0]?.id ?? '')
      setVpPriceRaw('')
      setVpShipRaw('0')
      setVpRateRaw('')
      setVpLeadDays('2')
      setVpDate(todayISO())
    }
    setVpErr(null)
    setPriceOpen(true)
  }

  async function handleSavePrice(e: FormEvent) {
    e.preventDefault()
    if (!detailVendor) return
    setVpErr(null)
    if (!vpItemId) {
      setVpErr('Pilih barang terlebih dahulu.')
      return
    }
    const parsedPrice = parseMoneyInput(vpPriceRaw, priceCurrency)
    if (!parsedPrice.valid) {
      setVpErr(parsedPrice.error ?? 'Harga per satuan wajib lebih dari 0.')
      return
    }
    const parsedShip = parseMoneyInput(vpShipRaw || '0', priceCurrency, true)
    if (!parsedShip.valid) {
      setVpErr(parsedShip.error ?? 'Ongkir tidak valid.')
      return
    }
    const parsedRate = priceIsForeign ? parseRateInput(vpRateRaw) : null
    if (parsedRate && !parsedRate.valid) {
      setVpErr(parsedRate.error)
      return
    }
    const days = Math.round(Number(vpLeadDays))
    if (!Number.isFinite(days) || days < 1) {
      setVpErr('Lama kirim minimal 1 hari.')
      return
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(vpDate.trim())) {
      setVpErr('Tanggal berlaku wajib diisi.')
      return
    }

    setSavingPrice(true)
    const err = await upsertVendorPrice({
      vendor_id: detailVendor.id,
      item_id: vpItemId,
      unit_price: parsedPrice.value,
      shipping: parsedShip.value,
      fx_rate: parsedRate?.value ?? null,
      lead_days: days,
      effective_date: vpDate.trim(),
    })
    setSavingPrice(false)
    if (err) {
      setVpErr(err)
      return
    }
    setPriceOpen(false)
    toast.success(
      editingPrice
        ? 'Harga diubah (harga lama tersimpan di riwayat).'
        : 'Harga vendor disimpan.',
    )
  }

  if (loading) return <VendorsSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reload()} />

  return (
    <div className="space-y-4">
      <FadeIn className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="hidden text-[22px] font-bold md:block">
          Vendor
        </h1>
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Checkbox
              id="chk-arch-vendors"
              checked={showArchived}
              onCheckedChange={(v) => setShowArchived(Boolean(v))}
            />
            <Label
              htmlFor="chk-arch-vendors"
              className="cursor-pointer text-xs font-normal text-muted-foreground"
            >
              Tampilkan arsip
            </Label>
          </div>
          <Button type="button" onClick={openNewVendor}>
            <Plus className="h-4 w-4" />
            Tambah vendor
          </Button>
        </div>
      </FadeIn>

      <FadeIn>
        <Card className="overflow-hidden">
          <CardHeader className="border-b border-border py-3.5">
            <CardTitle className="text-base font-semibold">
              Daftar vendor ({visibleVendors.length})
            </CardTitle>
          </CardHeader>
          <CardContent className="p-0">
            {visibleVendors.length === 0 ? (
              <div className="flex flex-col items-center justify-center gap-2 px-4 py-12 text-center">
                <p className="text-sm font-semibold">Belum ada vendor</p>
                <p className="text-xs text-muted-foreground">
                  Tambahkan vendor beserta daftar harganya agar bisa dibandingkan
                  saat permintaan pembelian.
                </p>
              </div>
            ) : (
              <>
                <div className="hidden md:block">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Vendor</TableHead>
                        <TableHead>Fokus barang</TableHead>
                        <TableHead>Kota</TableHead>
                        <TableHead>Termin</TableHead>
                        <TableHead>Mata uang</TableHead>
                        <TableHead className="text-right">Daftar harga</TableHead>
                        <TableHead className="text-right">Aksi</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {visibleVendors.map((v) => {
                        const count = priceCountByVendor.get(v.id) ?? 0
                        const archived = Boolean(v.archived_at)
                        return (
                          <TableRow
                            key={v.id}
                            className={archived ? 'opacity-60' : ''}
                          >
                            <TableCell className="font-semibold">
                              <Button
                                type="button"
                                variant="link"
                                className="h-auto p-0 font-semibold text-foreground"
                                onClick={() => setDetailVendorId(v.id)}
                              >
                                {v.name}
                              </Button>
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {v.specialty || '—'}
                            </TableCell>
                            <TableCell className="text-muted-foreground">
                              {formatVendorPlace(v) || '—'}
                            </TableCell>
                            <TableCell className="whitespace-nowrap">{v.payment_term}</TableCell>
                            <TableCell>{currencyOf(v)}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {count} barang
                            </TableCell>
                            <TableCell className="text-right">
                              <div className="flex justify-end gap-1.5">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setDetailVendorId(v.id)}
                                >
                                  Daftar harga
                                </Button>
                                {archived ? (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => void handleRestore(v)}
                                  >
                                    Pulihkan
                                  </Button>
                                ) : (
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => openEditVendor(v)}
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
                  {visibleVendors.map((v) => {
                    const count = priceCountByVendor.get(v.id) ?? 0
                    const archived = Boolean(v.archived_at)
                    return (
                      <div
                        key={v.id}
                        className={`space-y-3 p-4 ${archived ? 'opacity-60' : ''}`}
                      >
                        <div>
                          <p className="text-sm font-semibold leading-snug">{v.name}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {formatVendorPlace(v) || 'Kota belum diisi'}
                          </p>
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {count} harga · {v.payment_term}
                          {isForeign(v) && ` · ${v.currency}`}
                        </p>
                        <div className="flex flex-wrap gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setDetailVendorId(v.id)}
                          >
                            Daftar harga
                          </Button>
                          {archived ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => void handleRestore(v)}
                            >
                              Pulihkan
                            </Button>
                          ) : (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              onClick={() => openEditVendor(v)}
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

      {/* Dialog Tambah / Ubah Vendor */}
      <Dialog open={formOpen} onOpenChange={setFormOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{editing ? 'Ubah Vendor' : 'Tambah Vendor'}</DialogTitle>
            <DialogDescription>
              Data pemasok dan syarat pembayaran baku untuk pengadaan.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSaveVendor} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="v-name">Nama vendor</Label>
              <Input
                id="v-name"
                value={vName}
                onChange={(e) => {
                  setVName(e.target.value)
                  if (vErr) setVErr(null)
                }}
                placeholder="mis. PT Pemasok Utama"
              />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="v-spec">Fokus barang</Label>
                <Input
                  id="v-spec"
                  value={vSpec}
                  onChange={(e) => setVSpec(e.target.value)}
                  placeholder="mis. Pupuk & Bibit"
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="v-city">Kota</Label>
                <Input
                  id="v-city"
                  value={vCity}
                  onChange={(e) => setVCity(e.target.value)}
                  placeholder="mis. Kota domisili"
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="v-country">Negara</Label>
                <Input
                  id="v-country"
                  value={vCountry}
                  disabled={fxSchemaMissing}
                  onChange={(e) => setVCountry(e.target.value)}
                  placeholder={DEFAULT_COUNTRY}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="v-currency">Mata uang</Label>
                <Select
                  value={vCurrency}
                  onValueChange={(v) => setVCurrency(v as Currency)}
                  disabled={fxSchemaMissing}
                >
                  <SelectTrigger id="v-currency">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {CURRENCIES.map((c) => (
                      <SelectItem key={c.code} value={c.code}>
                        {c.code} · {c.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {fxSchemaMissing ? (
                <p className="text-xs text-warning sm:col-span-2">
                  Negara dan mata uang baru bisa dipilih setelah Migrasi 10
                  dijalankan di SQL Editor Supabase.
                </p>
              ) : (
                editing &&
                currencyOf(editing) !== vCurrency &&
                (priceCountByVendor.get(editing.id) ?? 0) > 0 && (
                  <p className="text-xs text-warning sm:col-span-2">
                    Harga lama dalam {currencyOf(editing)} tetap tersimpan, tetapi
                    tidak dipakai di penawaran baru. Isi ulang harganya dalam{' '}
                    {vCurrency}.
                  </p>
                )
              )}
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="v-phone">Telepon</Label>
                <Input
                  id="v-phone"
                  value={vPhone}
                  onChange={(e) => {
                    setVPhone(e.target.value)
                    if (vErr) setVErr(null)
                  }}
                  placeholder="08xx / +62 812-..."
                />
                <p className="text-xs text-muted-foreground">
                  Angka, spasi, +, - (minimal 8 digit, opsional)
                </p>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="v-term">Termin</Label>
                <Select value={vTerm} onValueChange={setVTerm}>
                  <SelectTrigger id="v-term">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_TERMS.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            {vErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {vErr}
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
                <Button type="submit" disabled={savingVendor}>
                  {savingVendor && <Loader2 className="h-4 w-4 animate-spin" />}
                  Simpan
                </Button>
              </div>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Dialog Detail Vendor & Daftar Harga (+ Riwayat) */}
      <Dialog
        open={Boolean(detailVendor)}
        onOpenChange={(o) => {
          if (!o) setDetailVendorId(null)
        }}
      >
        <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
          {detailVendor && (
            <>
              <DialogHeader>
                <DialogTitle>{detailVendor.name}</DialogTitle>
                <DialogDescription>
                  {detailVendor.specialty || 'Pemasok'}
                </DialogDescription>
              </DialogHeader>

              <DetailList
                className="rounded-lg border border-border p-4 sm:grid-cols-4"
                rows={[
                  ['Lokasi', formatVendorPlace(detailVendor)],
                  ['Telepon', detailVendor.phone],
                  ['Termin', detailVendor.payment_term],
                  ['Mata uang', priceCurrency],
                ]}
              />

              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">
                    Daftar harga ({detailPrices.length})
                  </p>
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => openPriceModal(null)}
                    disabled={activeItems.length === 0}
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Tambah harga
                  </Button>
                </div>

                {detailPrices.length === 0 ? (
                  <p className="rounded-lg border border-border bg-muted/40 p-6 text-center text-xs text-muted-foreground">
                    Belum ada daftar harga untuk vendor ini.
                  </p>
                ) : (
                  <>
                    <div className="hidden rounded-lg border border-border md:block">
                      <Table>
                        <TableHeader>
                          <TableRow>
                            <TableHead>Barang</TableHead>
                            <TableHead className="text-right">
                              Harga/satuan
                            </TableHead>
                            <TableHead className="text-right">Ongkir</TableHead>
                            <TableHead className="text-right">
                              Lama kirim
                            </TableHead>
                            <TableHead>Berlaku</TableHead>
                            <TableHead className="text-right">Aksi</TableHead>
                          </TableRow>
                        </TableHeader>
                        <TableBody>
                          {detailPrices.map(({ vp, item }) => (
                            <TableRow key={vp.id}>
                              <TableCell className="py-3 font-semibold">
                                {item?.name ?? 'Barang'}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right font-semibold tabular-nums">
                                {unitPriceText(vp)}
                                <span className="font-normal text-muted-foreground">
                                  /{item?.unit ?? 'unit'}
                                </span>
                                {isForeign(vp) && (
                                  <p className="mt-0.5 text-xs font-normal text-muted-foreground">
                                    {formatIDR(vp.unit_price)}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right tabular-nums">
                                {shippingText(vp)}
                              </TableCell>
                              <TableCell className="whitespace-nowrap text-right tabular-nums">
                                {vp.lead_days} hari
                              </TableCell>
                              <TableCell className="whitespace-nowrap tabular-nums">
                                {formatDateShortID(vp.effective_date)}
                                {isForeign(vp) && (
                                  <p className="mt-0.5 text-xs text-muted-foreground">
                                    Kurs {formatRate(vp.fx_rate)}
                                  </p>
                                )}
                              </TableCell>
                              <TableCell className="text-right">
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => openPriceModal(vp)}
                                >
                                  Ubah
                                </Button>
                              </TableCell>
                            </TableRow>
                          ))}
                        </TableBody>
                      </Table>
                    </div>

                    <div className="space-y-2 md:hidden">
                      {detailPrices.map(({ vp, item }) => (
                        <div
                          key={vp.id}
                          className="space-y-3 rounded-lg border border-border p-4"
                        >
                          <p className="text-sm font-semibold leading-snug">
                            {item?.name ?? 'Barang'}
                          </p>
                          <DetailList
                            rows={[
                              [`Harga/${item?.unit ?? 'unit'}`, unitPriceText(vp)],
                              ['Setara rupiah', isForeign(vp) && formatIDR(vp.unit_price)],
                              ['Ongkir', shippingText(vp)],
                              ['Kurs', isForeign(vp) && formatRate(vp.fx_rate)],
                              ['Lama kirim', `${vp.lead_days} hari`],
                              ['Berlaku', formatDateShortID(vp.effective_date)],
                            ]}
                          />
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => openPriceModal(vp)}
                          >
                            Ubah
                          </Button>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setDetailVendorId(null)}
                >
                  Tutup
                </Button>
              </DialogFooter>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Dialog Tambah / Ubah Harga Vendor */}
      <Dialog open={priceOpen} onOpenChange={setPriceOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {editingPrice ? 'Ubah Harga Vendor' : 'Tambah Harga Vendor'}
            </DialogTitle>
            <DialogDescription>
              {editingPrice
                ? 'Harga lama otomatis disimpan ke riwayat.'
                : detailVendor?.name}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleSavePrice} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="vp-item">Barang</Label>
              <Select
                value={vpItemId}
                onValueChange={setVpItemId}
                disabled={Boolean(editingPrice)}
              >
                <SelectTrigger id="vp-item">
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
                <Label htmlFor="vp-price">
                  Harga per satuan ({currencyLabel(priceCurrency)})
                </Label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
                    {currencyLabel(priceCurrency)}
                  </span>
                  <Input
                    id="vp-price"
                    type="text"
                    inputMode="decimal"
                    value={vpPriceRaw}
                    onChange={(e) => {
                      setVpPriceRaw(moneyDraft(e.target.value, priceCurrency))
                      if (vpErr) setVpErr(null)
                    }}
                    placeholder="0"
                    className={`tabular-nums ${priceIsForeign ? 'pl-12' : 'pl-9'}`}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vp-ship">
                  Ongkir ({currencyLabel(priceCurrency)})
                </Label>
                <div className="relative">
                  <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">
                    {currencyLabel(priceCurrency)}
                  </span>
                  <Input
                    id="vp-ship"
                    type="text"
                    inputMode="decimal"
                    value={vpShipRaw}
                    onChange={(e) => {
                      setVpShipRaw(moneyDraft(e.target.value, priceCurrency))
                      if (vpErr) setVpErr(null)
                    }}
                    placeholder="0"
                    className={`tabular-nums ${priceIsForeign ? 'pl-12' : 'pl-9'}`}
                  />
                </div>
              </div>
            </div>
            {priceIsForeign && (
              <div className="space-y-1.5">
                <Label htmlFor="vp-rate">Kurs (Rp per 1 {priceCurrency})</Label>
                <Input
                  id="vp-rate"
                  type="text"
                  inputMode="decimal"
                  value={vpRateRaw}
                  onChange={(e) => {
                    setVpRateRaw(rateDraft(e.target.value, priceCurrency))
                    if (vpErr) setVpErr(null)
                  }}
                  placeholder="mis. 18.250"
                  className="tabular-nums"
                />
                <p className="text-xs text-muted-foreground">
                  {vpPreview !== null
                    ? `Setara ${formatIDR(vpPreview)} per satuan.`
                    : 'Isi sendiri dari kurs bank Anda hari ini.'}
                </p>
              </div>
            )}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="vp-days">Lama kirim (hari)</Label>
                <Input
                  id="vp-days"
                  type="number"
                  min={1}
                  value={vpLeadDays}
                  onChange={(e) => setVpLeadDays(e.target.value)}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="vp-date">Tanggal berlaku</Label>
                <Input
                  id="vp-date"
                  type="date"
                  required
                  value={vpDate}
                  onChange={(e) => setVpDate(e.target.value)}
                />
              </div>
            </div>
            {editingPrice && <PriceHistory history={editingPrice.history} />}
            {vpErr && (
              <p className="text-xs font-medium text-expense-foreground">
                {vpErr}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setPriceOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit" disabled={savingPrice}>
                {savingPrice && <Loader2 className="h-4 w-4 animate-spin" />}
                Simpan harga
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
              Histori penawaran dan pesanan tetap utuh. Vendor tidak muncul di
              pilihan pengadaan baru sampai dipulihkan.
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
