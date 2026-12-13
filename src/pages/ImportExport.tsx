import { useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Loader2,
  UploadCloud,
} from 'lucide-react'
import { toast } from 'sonner'
import { useFinanceData } from '@/context/FinanceDataContext'
import { useImport, type ImportResult } from '@/hooks/useImport'
import { balanceBefore } from '@/utils/balance'
import { buildReport } from '@/utils/report'
import { saveBlob } from '@/utils/export/save'
import {
  importTemplateCsv,
  parseFile,
  type ParseResult,
} from '@/utils/import/parse'
import {
  fmtIn,
  fmtOut,
  formatDateShortID,
  formatIDR,
  MONTHS_ID,
  MONTHS_SHORT_ID,
  monthEndISO,
  monthLabel,
  monthStartISO,
  todayISO,
} from '@/utils/format'
import { ImportExportSkeleton } from '@/components/PageSkeletons'
import { ErrorState } from '@/components/ErrorState'
import { FadeIn } from '@/components/FadeUp'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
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

type ExportScope = 'week' | 'month' | 'year' | 'custom'
type ExportFormat = 'excel' | 'pdf' | 'word'

function isoOf(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`
}

const now = new Date()

export default function ImportExportPage() {
  const {
    activeWorkspace,
    activeTransactions: transactions,
    activeCategories: categories,
    overrides,
    loading,
    error,
    reloadTransactions,
    reloadCategories,
    reloadAll,
  } = useFinanceData()

  const { importRows, running } = useImport()
  const inputRef = useRef<HTMLInputElement>(null)

  // State Ekspor
  const [expScope, setExpScope] = useState<ExportScope>('month')
  const [expMonth, setExpMonth] = useState(now.getMonth())
  const [expYear, setExpYear] = useState(now.getFullYear())
  const [expWeek, setExpWeek] = useState(todayISO())
  const [expStart, setExpStart] = useState(
    monthStartISO(now.getFullYear(), now.getMonth()),
  )
  const [expEnd, setExpEnd] = useState(todayISO())
  const [expFormat, setExpFormat] = useState<ExportFormat>('excel')
  const [exporting, setExporting] = useState(false)

  // State Impor
  const [fileName, setFileName] = useState('')
  const [parsing, setParsing] = useState(false)
  const [parsed, setParsed] = useState<ParseResult | null>(null)
  const [result, setResult] = useState<ImportResult | null>(null)
  const [importError, setImportError] = useState<string | null>(null)

  const years = useMemo(() => {
    const set = new Set<number>([now.getFullYear()])
    transactions.forEach((t) => set.add(Number(t.date.slice(0, 4))))
    return Array.from(set).sort((a, b) => b - a)
  }, [transactions])

  const exportRange = useMemo(() => {
    if (expScope === 'year') {
      return {
        start: `${expYear}-01-01`,
        end: `${expYear}-12-31`,
        label: `Tahun ${expYear}`,
        slug: `Tahun-${expYear}`,
      }
    }
    if (expScope === 'week') {
      const base = new Date(`${expWeek}T00:00:00`)
      const dow = (base.getDay() + 6) % 7
      const mon = new Date(base)
      mon.setDate(base.getDate() - dow)
      const sun = new Date(mon)
      sun.setDate(mon.getDate() + 6)
      return {
        start: isoOf(mon),
        end: isoOf(sun),
        label: `${mon.getDate()} ${MONTHS_SHORT_ID[mon.getMonth()]} s.d. ${sun.getDate()} ${MONTHS_SHORT_ID[sun.getMonth()]} ${sun.getFullYear()}`,
        slug: `Minggu-${isoOf(mon)}`,
      }
    }
    if (expScope === 'custom') {
      let a = expStart
      let b = expEnd
      if (a > b) [a, b] = [b, a]
      return {
        start: a,
        end: b,
        label: `${formatDateShortID(a)} s.d. ${formatDateShortID(b)}`,
        slug: `${a}_${b}`,
      }
    }
    return {
      start: monthStartISO(expYear, expMonth),
      end: monthEndISO(expYear, expMonth),
      label: monthLabel(expYear, expMonth),
      slug: monthLabel(expYear, expMonth).replace(/\s+/g, '-'),
    }
  }, [expScope, expMonth, expYear, expWeek, expStart, expEnd])

  const exportSummary = useMemo(() => {
    const rows = transactions.filter(
      (t) => t.date >= exportRange.start && t.date <= exportRange.end,
    )
    const opening = balanceBefore(transactions, overrides, exportRange.start)
    const report = buildReport({
      transactions: rows,
      categories,
      periodLabel: exportRange.label,
      opening,
      overrides,
      startISO: exportRange.start,
      endISO: exportRange.end,
    })
    return { rows, report }
  }, [transactions, overrides, categories, exportRange])

  async function handleExport() {
    setExporting(true)
    try {
      const { report } = exportSummary
      const base = `Keuanganku-${exportRange.slug}`
      if (expFormat === 'excel') {
        const { exportExcel } = await import('@/utils/export/excel')
        await exportExcel(report, `${base}.xlsx`)
      } else if (expFormat === 'pdf') {
        const { exportPdf } = await import('@/utils/export/pdf')
        await exportPdf(report, `${base}.pdf`)
      } else {
        const { exportWord } = await import('@/utils/export/word')
        await exportWord(report, `${base}.docx`)
      }
      toast.success(`Laporan ${expFormat.toUpperCase()} berhasil diunduh.`)
    } catch {
      toast.error('Gagal mengekspor laporan.')
    } finally {
      setExporting(false)
    }
  }

  function resetImport() {
    setFileName('')
    setParsed(null)
    setResult(null)
    setImportError(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  async function handleFile(file: File) {
    setImportError(null)
    setResult(null)
    setParsed(null)
    setFileName(file.name)
    setParsing(true)
    try {
      const res = await parseFile(file)
      setParsed(res)
    } catch {
      setImportError(
        'Gagal membaca berkas. Pastikan format .xlsx atau .csv yang valid.',
      )
    } finally {
      setParsing(false)
    }
  }

  async function handleImportCommit() {
    if (!parsed || parsed.rows.length === 0) return
    const res = await importRows(parsed.rows, categories, activeWorkspace?.id)
    setResult(res)
    await Promise.all([reloadTransactions(), reloadCategories()])
    toast.success(`${res.imported} transaksi berhasil diimpor.`)
  }

  function downloadTemplate() {
    const blob = new Blob([importTemplateCsv()], {
      type: 'text/csv;charset=utf-8;',
    })
    saveBlob(blob, 'template-import-keuanganku.csv')
    toast.success('Template CSV diunduh.')
  }

  if (loading) return <ImportExportSkeleton />
  if (error) return <ErrorState message={error} onRetry={() => void reloadAll()} />

  return (
    <div className="space-y-4">
      <FadeIn>
        <h1 className="hidden text-[22px] font-bold tracking-tight md:block">
          Impor / Ekspor
        </h1>
      </FadeIn>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* Kartu Ekspor */}
        <FadeIn>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="text-base font-semibold">
                Ekspor laporan
              </CardTitle>
              <CardDescription>
                Unduh ringkasan dan daftar transaksi ke Excel, PDF, atau Word.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-1.5">
                <Label>Rentang waktu</Label>
                <Tabs
                  value={expScope}
                  onValueChange={(v) => setExpScope(v as ExportScope)}
                >
                  <TabsList className="grid w-full grid-cols-4">
                    <TabsTrigger value="week">Minggu</TabsTrigger>
                    <TabsTrigger value="month">Bulan</TabsTrigger>
                    <TabsTrigger value="year">Tahun</TabsTrigger>
                    <TabsTrigger value="custom">Kustom</TabsTrigger>
                  </TabsList>
                </Tabs>
              </div>

              {expScope === 'week' && (
                <div className="space-y-1.5">
                  <Label htmlFor="exp-week">Tanggal dalam minggu tersebut</Label>
                  <Input
                    id="exp-week"
                    type="date"
                    value={expWeek}
                    onChange={(e) => setExpWeek(e.target.value)}
                  />
                </div>
              )}

              {expScope === 'month' && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="exp-month">Bulan</Label>
                    <Select
                      value={String(expMonth)}
                      onValueChange={(v) => setExpMonth(Number(v))}
                    >
                      <SelectTrigger id="exp-month">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {MONTHS_ID.map((m, i) => (
                          <SelectItem key={m} value={String(i)}>
                            {m}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="exp-year-m">Tahun</Label>
                    <Select
                      value={String(expYear)}
                      onValueChange={(v) => setExpYear(Number(v))}
                    >
                      <SelectTrigger id="exp-year-m">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {years.map((y) => (
                          <SelectItem key={y} value={String(y)}>
                            {y}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
              )}

              {expScope === 'year' && (
                <div className="space-y-1.5">
                  <Label htmlFor="exp-year">Tahun</Label>
                  <Select
                    value={String(expYear)}
                    onValueChange={(v) => setExpYear(Number(v))}
                  >
                    <SelectTrigger id="exp-year">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {years.map((y) => (
                        <SelectItem key={y} value={String(y)}>
                          {y}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {expScope === 'custom' && (
                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1.5">
                    <Label htmlFor="exp-start">Dari</Label>
                    <Input
                      id="exp-start"
                      type="date"
                      value={expStart}
                      onChange={(e) => setExpStart(e.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="exp-end">Sampai</Label>
                    <Input
                      id="exp-end"
                      type="date"
                      value={expEnd}
                      onChange={(e) => setExpEnd(e.target.value)}
                    />
                  </div>
                </div>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="exp-fmt">Format berkas</Label>
                <Select
                  value={expFormat}
                  onValueChange={(v) => setExpFormat(v as ExportFormat)}
                >
                  <SelectTrigger id="exp-fmt">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="excel">Excel (.xlsx)</SelectItem>
                    <SelectItem value="pdf">PDF (.pdf)</SelectItem>
                    <SelectItem value="word">Word (.docx)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5 rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Periode</span>
                  <span className="font-semibold">{exportRange.label}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Transaksi</span>
                  <span className="font-semibold tabular-nums">
                    {exportSummary.rows.length}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Pemasukan</span>
                  <span className="font-semibold tabular-nums text-income-foreground">
                    {fmtIn(exportSummary.report.incomeWithCarry)}
                  </span>
                </div>
                {exportSummary.report.opening !== 0 && (
                  <p className="text-right text-[11px] text-muted-foreground">
                    Termasuk saldo awal {formatIDR(exportSummary.report.opening)}
                  </p>
                )}
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Pengeluaran</span>
                  <span className="font-semibold tabular-nums text-expense-foreground">
                    {fmtOut(exportSummary.report.expense)}
                  </span>
                </div>
              </div>

              <Button
                type="button"
                onClick={handleExport}
                disabled={exporting}
                className="w-full"
              >
                {exporting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Download className="h-4 w-4" />
                )}
                Ekspor laporan
              </Button>
            </CardContent>
          </Card>
        </FadeIn>

        {/* Kartu Impor */}
        <FadeIn>
          <Card className="h-full">
            <CardHeader className="flex-row items-start justify-between gap-2 space-y-0">
              <div className="space-y-1">
                <CardTitle className="text-base font-semibold">
                  Impor transaksi
                </CardTitle>
                <CardDescription>
                  Unggah berkas .xlsx atau .csv dari mutasi atau template.
                </CardDescription>
              </div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={downloadTemplate}
              >
                <Download className="h-3.5 w-3.5" />
                Template CSV
              </Button>
            </CardHeader>
            <CardContent className="space-y-4">
              {result ? (
                <div className="space-y-3">
                  <div className="flex items-start gap-3 rounded-lg border border-income/30 bg-income-muted p-3">
                    <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-income-foreground" />
                    <div className="text-xs">
                      <p className="font-semibold text-foreground">
                        Impor selesai
                      </p>
                      <p className="mt-0.5 text-muted-foreground">
                        {result.imported} transaksi ditambahkan
                        {result.createdCategories > 0
                          ? `, ${result.createdCategories} kategori baru dibuat`
                          : ''}
                        {result.skipped > 0
                          ? `, ${result.skipped} dilewati`
                          : ''}
                        .
                      </p>
                    </div>
                  </div>

                  {result.errors.length > 0 && (
                    <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
                      <p className="mb-1 font-medium text-foreground">
                        Catatan:
                      </p>
                      <ul className="list-disc space-y-0.5 pl-4">
                        {result.errors.map((err, i) => (
                          <li key={i}>{err}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <Button
                    type="button"
                    variant="outline"
                    onClick={resetImport}
                    className="w-full"
                  >
                    Impor berkas lain
                  </Button>
                </div>
              ) : (
                <>
                  {/* Satu-satunya pengecualian input file tersembunyi (bagian 3) */}
                  <input
                    ref={inputRef}
                    type="file"
                    accept=".xlsx,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0]
                      if (f) void handleFile(f)
                    }}
                  />

                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => inputRef.current?.click()}
                    className="h-32 w-full flex-col gap-2 border-dashed bg-muted/30"
                  >
                    {parsing ? (
                      <Loader2 className="h-6 w-6 animate-spin text-primary" />
                    ) : (
                      <UploadCloud className="h-6 w-6 text-primary" />
                    )}
                    <span className="text-sm font-medium">
                      {fileName || 'Pilih berkas .xlsx atau .csv'}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      Klik untuk memilih file
                    </span>
                  </Button>

                  {importError && (
                    <p className="rounded-md bg-expense-muted px-3 py-2 text-xs font-medium text-expense-foreground">
                      {importError}
                    </p>
                  )}

                  {parsed && parsed.rows.length > 0 && (
                    <div className="space-y-3">
                      <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
                        <p className="font-semibold text-foreground">
                          {parsed.rows.length} transaksi siap diimpor
                        </p>
                        {parsed.skipped > 0 && (
                          <p className="mt-0.5 text-muted-foreground">
                            {parsed.skipped} baris dilewati karena tanggal /
                            nominal tidak valid.
                          </p>
                        )}
                      </div>

                      <div className="overflow-hidden rounded-lg border border-border">
                        <Table>
                          <TableHeader>
                            <TableRow>
                              <TableHead>Tanggal</TableHead>
                              <TableHead>Kategori</TableHead>
                              <TableHead className="text-right">
                                Nominal
                              </TableHead>
                            </TableRow>
                          </TableHeader>
                          <TableBody>
                            {parsed.rows.slice(0, 6).map((r, i) => (
                              <TableRow key={i}>
                                <TableCell className="text-xs text-muted-foreground">
                                  {formatDateShortID(r.date)}
                                </TableCell>
                                <TableCell className="text-xs font-medium">
                                  {r.category || 'Tanpa Kategori'}
                                </TableCell>
                                <TableCell
                                  className={`text-right text-xs font-semibold tabular-nums ${
                                    r.type === 'income'
                                      ? 'text-income-foreground'
                                      : 'text-expense-foreground'
                                  }`}
                                >
                                  {r.type === 'income'
                                    ? fmtIn(r.amount)
                                    : fmtOut(r.amount)}
                                </TableCell>
                              </TableRow>
                            ))}
                          </TableBody>
                        </Table>
                        {parsed.rows.length > 6 && (
                          <p className="border-t border-border px-3 py-2 text-center text-xs text-muted-foreground">
                            +{parsed.rows.length - 6} transaksi lainnya
                          </p>
                        )}
                      </div>

                      <div className="flex gap-2">
                        <Button
                          type="button"
                          variant="outline"
                          onClick={resetImport}
                          disabled={running}
                          className="flex-1"
                        >
                          Batal
                        </Button>
                        <Button
                          type="button"
                          onClick={handleImportCommit}
                          disabled={running}
                          className="flex-1"
                        >
                          {running && (
                            <Loader2 className="h-4 w-4 animate-spin" />
                          )}
                          Impor {parsed.rows.length} baris
                        </Button>
                      </div>
                    </div>
                  )}

                  {parsed && parsed.rows.length === 0 && (
                    <div className="flex items-start gap-2 rounded-lg border border-expense/30 bg-expense-muted p-3 text-xs text-expense-foreground">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <div>
                        <p className="font-semibold">
                          Tidak ada transaksi terbaca
                        </p>
                        {parsed.errors.map((err, i) => (
                          <p key={i} className="mt-0.5">
                            {err}
                          </p>
                        ))}
                      </div>
                    </div>
                  )}
                </>
              )}
            </CardContent>
          </Card>
        </FadeIn>
      </div>
    </div>
  )
}
