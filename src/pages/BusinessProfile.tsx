import { useEffect, useState, type FormEvent } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import type { DocType, Workspace } from '@/types'
import { shiftDateISO, todayISO } from '@/utils/format'
import {
  DEFAULT_PO_NUMBER_FORMAT,
  formatPoNumber,
  validatePoNumberFormat,
} from '@/utils/procurement'
import { ReceiptPaper } from '@/components/ReceiptPaper'
import { BusinessProfileSkeleton } from '@/components/PageSkeletons'
import { FadeIn } from '@/components/FadeUp'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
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

export default function BusinessProfilePage() {
  const {
    activeWorkspace,
    receipts,
    wsLoading,
    updateWorkspace,
    archiveBusiness,
  } = useFinanceData()

  const [name, setName] = useState('')
  const [bizType, setBizType] = useState('')
  const [address, setAddress] = useState('')
  const [phone, setPhone] = useState('')
  const [paper, setPaper] = useState<'58' | '80'>('80')
  const [defaultDoc, setDefaultDoc] = useState<DocType>('invoice')
  const [isPkp, setIsPkp] = useState(false)
  const [footer, setFooter] = useState('')
  const [legalName, setLegalName] = useState('')
  const [taxId, setTaxId] = useState('')
  const [bankName, setBankName] = useState('')
  const [bankAccountNo, setBankAccountNo] = useState('')
  const [bankAccountName, setBankAccountName] = useState('')
  const [signatoryName, setSignatoryName] = useState('')
  const [signatoryTitle, setSignatoryTitle] = useState('')
  const [poFormat, setPoFormat] = useState(DEFAULT_PO_NUMBER_FORMAT)
  const [saving, setSaving] = useState(false)
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false)
  const [archiving, setArchiving] = useState(false)

  useEffect(() => {
    if (!activeWorkspace) return
    setName(activeWorkspace.name || '')
    setBizType(activeWorkspace.business_type || '')
    setAddress(activeWorkspace.address || '')
    setPhone(activeWorkspace.phone || '')
    setPaper(activeWorkspace.receipt_paper === 58 ? '58' : '80')
    setDefaultDoc(activeWorkspace.default_doc_type || 'invoice')
    setIsPkp(Boolean(activeWorkspace.is_pkp))
    setFooter(activeWorkspace.receipt_footer || '')
    setLegalName(activeWorkspace.legal_name || '')
    setTaxId(activeWorkspace.tax_id || '')
    setBankName(activeWorkspace.bank_name || '')
    setBankAccountNo(activeWorkspace.bank_account_no || '')
    setBankAccountName(activeWorkspace.bank_account_name || '')
    setSignatoryName(activeWorkspace.signatory_name || '')
    setSignatoryTitle(activeWorkspace.signatory_title || '')
    setPoFormat(activeWorkspace.po_number_format || DEFAULT_PO_NUMBER_FORMAT)
  }, [activeWorkspace])

  if (wsLoading || !activeWorkspace) return <BusinessProfileSkeleton />

  const liveProfile: Workspace = {
    ...activeWorkspace,
    name: name || activeWorkspace.name,
    business_type: bizType || null,
    address: address || null,
    phone: phone || null,
    receipt_paper: paper === '58' ? 58 : 80,
    default_doc_type: defaultDoc,
    is_pkp: isPkp,
    receipt_footer: footer || null,
    legal_name: legalName || name || null,
    tax_id: taxId || null,
    bank_name: bankName || null,
    bank_account_no: bankAccountNo || null,
    bank_account_name: bankAccountName || legalName || name || null,
    signatory_name: signatoryName || null,
    signatory_title: signatoryTitle || null,
  }

  const sampleToday = todayISO()
  const sampleYyyy = sampleToday.slice(0, 4)
  const sampleYyMm = `${sampleToday.slice(2, 4)}${sampleToday.slice(5, 7)}`
  const baseSample =
    receipts.find((r) => r.doc_type === defaultDoc && !r.voided_at) ??
    receipts[0] ?? {
      number:
        defaultDoc === 'invoice'
          ? `INV/${sampleYyyy}/${sampleToday.slice(5, 7)}/001`
          : `NT-${sampleYyMm}-001`,
      doc_type: defaultDoc,
      date: sampleToday,
      due_date: shiftDateISO(sampleToday, 14),
      customer_name: 'Pelanggan Contoh',
      customer_address: 'Alamat pelanggan',
      customer_tax_id: null,
      payment_method: 'transfer' as const,
      status: 'unpaid' as const,
      discount: 0,
      tax_rate: isPkp ? 11 : 0,
      items: [
        { name: 'Produk / Jasa Utama', unit: 'unit', qty: 2, unit_price: 250000 },
      ],
    }

  // Simulasi langsung toggle PKP pada contoh pratinjau halaman Profil Usaha
  const sampleDoc = {
    ...baseSample,
    tax_rate:
      baseSample.doc_type === 'invoice' ? (isPkp ? baseSample.tax_rate || 11 : 0) : 0,
  }

  const poFormatCheck = validatePoNumberFormat(poFormat)
  const poFormatPreview = poFormatCheck.valid
    ? formatPoNumber(poFormatCheck.value, 1, todayISO())
    : null

  async function handleSave(e: FormEvent) {
    e.preventDefault()
    if (!activeWorkspace) return
    if (!name.trim()) {
      toast.error('Nama usaha wajib diisi.')
      return
    }
    const fmtCheck = validatePoNumberFormat(poFormat)
    if (!fmtCheck.valid) {
      toast.error(fmtCheck.error ?? 'Format nomor PO tidak valid.')
      return
    }
    setSaving(true)
    const err = await updateWorkspace(activeWorkspace.id, {
      name: name.trim(),
      business_type: bizType.trim() || null,
      address: address.trim() || null,
      phone: phone.trim() || null,
      receipt_paper: paper === '58' ? 58 : 80,
      default_doc_type: defaultDoc,
      is_pkp: isPkp,
      receipt_footer: footer.trim() || null,
      legal_name: legalName.trim() || null,
      tax_id: taxId.trim() || null,
      bank_name: bankName.trim() || null,
      bank_account_no: bankAccountNo.trim() || null,
      bank_account_name: bankAccountName.trim() || null,
      signatory_name: signatoryName.trim() || null,
      signatory_title: signatoryTitle.trim() || null,
      po_number_format: fmtCheck.value,
    })
    setSaving(false)
    if (err) toast.error(err)
    else toast.success('Profil usaha disimpan.')
  }

  async function handleCloseBusiness() {
    if (!activeWorkspace) return
    setArchiving(true)
    const err = await archiveBusiness(activeWorkspace.id)
    setArchiving(false)
    if (err) {
      toast.error(err)
      return
    }
    setCloseConfirmOpen(false)
    toast.success('Mode bisnis dinonaktifkan. Data tetap aman.')
  }

  return (
    <div className="space-y-4">
      <FadeIn>
        <h1 className="hidden text-[22px] font-bold tracking-tight md:block">
          Profil Usaha
        </h1>
      </FadeIn>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[400px_1fr]">
        <FadeIn>
          <Card>
            <CardHeader>
              <CardTitle className="text-base font-semibold">Identitas</CardTitle>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleSave} className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor="pf-name">Nama usaha</Label>
                  <Input
                    id="pf-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pf-kind">Jenis usaha</Label>
                  <Input
                    id="pf-kind"
                    value={bizType}
                    onChange={(e) => setBizType(e.target.value)}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pf-addr">Alamat</Label>
                  <Textarea
                    id="pf-addr"
                    rows={2}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-phone">Telepon</Label>
                    <Input
                      id="pf-phone"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label>Kertas struk</Label>
                    <Tabs
                      value={paper}
                      onValueChange={(v) => setPaper(v as '58' | '80')}
                    >
                      <TabsList className="grid w-full grid-cols-2">
                        <TabsTrigger value="58">58 mm</TabsTrigger>
                        <TabsTrigger value="80">80 mm</TabsTrigger>
                      </TabsList>
                    </Tabs>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label>Dokumen bawaan</Label>
                  <Tabs
                    value={defaultDoc}
                    onValueChange={(v) => setDefaultDoc(v as DocType)}
                  >
                    <TabsList className="grid w-full grid-cols-2">
                      <TabsTrigger value="receipt">Struk</TabsTrigger>
                      <TabsTrigger value="invoice">Invoice A4</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <Checkbox
                    id="pf-pkp"
                    checked={isPkp}
                    onCheckedChange={(v) => setIsPkp(Boolean(v))}
                  />
                  <Label htmlFor="pf-pkp" className="cursor-pointer font-normal">
                    Pengusaha Kena Pajak (PKP)
                  </Label>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pf-footer">Catatan kaki struk</Label>
                  <Input
                    id="pf-footer"
                    value={footer}
                    onChange={(e) => setFooter(e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-legal">Nama resmi</Label>
                    <Input
                      id="pf-legal"
                      value={legalName}
                      onChange={(e) => setLegalName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-npwp">NPWP</Label>
                    <Input
                      id="pf-npwp"
                      value={taxId}
                      onChange={(e) => setTaxId(e.target.value)}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-bank">Bank</Label>
                    <Input
                      id="pf-bank"
                      value={bankName}
                      onChange={(e) => setBankName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-acc">No. rekening</Label>
                    <Input
                      id="pf-acc"
                      value={bankAccountNo}
                      onChange={(e) => setBankAccountNo(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="pf-acc-name">Atas nama rekening</Label>
                  <Input
                    id="pf-acc-name"
                    value={bankAccountName}
                    onChange={(e) => setBankAccountName(e.target.value)}
                  />
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-signer">Penanda tangan</Label>
                    <Input
                      id="pf-signer"
                      value={signatoryName}
                      onChange={(e) => setSignatoryName(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="pf-title">Jabatan</Label>
                    <Input
                      id="pf-title"
                      value={signatoryTitle}
                      onChange={(e) => setSignatoryTitle(e.target.value)}
                    />
                  </div>
                </div>

                <div className="space-y-1.5 rounded-lg border border-border bg-muted/30 p-3">
                  <Label htmlFor="pf-po-format">Format nomor PO</Label>
                  <Input
                    id="pf-po-format"
                    value={poFormat}
                    onChange={(e) => setPoFormat(e.target.value)}
                    placeholder={DEFAULT_PO_NUMBER_FORMAT}
                    className="bg-background font-mono text-xs"
                  />
                  <p className="text-[11px] text-muted-foreground">
                    Kode: <code>{'{NOMOR}'}</code> (3 digit),{' '}
                    <code>{'{TAHUN}'}</code>, <code>{'{BULAN}'}</code> (2 digit),{' '}
                    <code>{'{ROMAWI}'}</code>. Contoh:{' '}
                    <code>{'{NOMOR}/PO/TMS/{ROMAWI}/{TAHUN}'}</code>.
                  </p>
                  {poFormatPreview ? (
                    <p className="text-xs font-medium text-foreground">
                      Contoh hasil:{' '}
                      <span className="font-mono">{poFormatPreview}</span>
                    </p>
                  ) : (
                    <p className="text-xs font-medium text-expense-foreground">
                      {poFormatCheck.error}
                    </p>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setCloseConfirmOpen(true)}
                    className="text-expense-foreground hover:bg-expense-muted"
                  >
                    Tutup mode bisnis
                  </Button>
                  <Button type="submit" size="sm" disabled={saving}>
                    {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                    Simpan
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        </FadeIn>

        <FadeIn>
          <Card>
            <CardHeader>
              <CardTitle className="text-base font-semibold">
                Pratinjau dokumen
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="rounded-lg border border-border bg-muted/40 p-3">
                <ReceiptPaper
                  profile={liveProfile}
                  receipt={{
                    ...sampleDoc,
                    tax_rate:
                      defaultDoc === 'invoice' && isPkp
                        ? sampleDoc.tax_rate || 11
                        : 0,
                  }}
                />
              </div>
            </CardContent>
          </Card>
        </FadeIn>
      </div>

      <AlertDialog open={closeConfirmOpen} onOpenChange={setCloseConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Tutup mode bisnis?</AlertDialogTitle>
            <AlertDialogDescription>
              Buku bisnis beserta transaksi dan notanya tidak dihapus; hanya
              diarsipkan dan bisa diaktifkan kembali kapan saja.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={archiving}>Batal</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault()
                void handleCloseBusiness()
              }}
              disabled={archiving}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {archiving && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Tutup mode bisnis
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
