import { useEffect, useState } from 'react'
import {
  ArrowRightLeft,
  ExternalLink,
  FileSpreadsheet,
  LogOut,
  Moon,
  RefreshCw,
  Sun,
  Unlink,
} from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useAuth } from '@/context/AuthContext'
import { useTheme } from '@/context/ThemeContext'
import { useFinanceData } from '@/context/FinanceDataContext'
import { supabase } from '@/lib/supabase'
import {
  GOOGLE_CLIENT_ID,
  SheetsError,
  createSpreadsheet,
  forgetToken,
  getToken,
  loadGoogleScript,
  sheetUrl,
  writeTabs,
} from '@/lib/googleSheets'
import { buildSheetTabs, type BusinessSheetData } from '@/utils/sheets'
import type { GoodsReceipt, ProcItem, PurchaseOrder } from '@/types'
import { FadeIn } from '@/components/FadeUp'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'

export default function SettingsPage() {
  const { user, demo, signOut, exitDemo } = useAuth()
  const { theme, toggle } = useTheme()
  const navigate = useNavigate()
  const {
    activeWorkspace,
    businessWorkspace,
    isBusiness,
    switchBook,
    activateBusiness,
  } = useFinanceData()

  const handleLogout = () => {
    if (demo) exitDemo()
    else void signOut()
  }

  const handleSwitchOrActivate = async () => {
    if (isBusiness) {
      switchBook('personal')
      navigate('/')
      toast.success('Pindah ke Saku Pribadi.')
      return
    }
    if (businessWorkspace) {
      switchBook('business')
      navigate('/')
      toast.success(`Pindah ke ${businessWorkspace.name}.`)
      return
    }
    const { error } = await activateBusiness({ name: 'Usaha Saya' })
    if (error) {
      toast.error(error)
      return
    }
    navigate('/')
    toast.success('Mode Bisnis diaktifkan.')
  }

  return (
    <div className="space-y-4">
      <FadeIn>
        <h1 className="hidden text-[22px] font-bold md:block">
          Pengaturan
        </h1>
      </FadeIn>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FadeIn>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="text-base font-semibold">
                Tampilan &amp; Saku
              </CardTitle>
              <CardDescription>
                Atur tema warna aplikasi, saku aktif, dan sesi masuk Anda.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium">Tema warna</p>
                  <p className="text-xs text-muted-foreground">
                    Saat ini: {theme === 'dark' ? 'Mode Gelap' : 'Mode Terang'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={toggle}
                >
                  {theme === 'dark' ? (
                    <>
                      <Sun className="h-4 w-4" />
                      Terang
                    </>
                  ) : (
                    <>
                      <Moon className="h-4 w-4" />
                      Gelap
                    </>
                  )}
                </Button>
              </div>

              <div className="flex items-start justify-between gap-3 border-t border-border pt-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">Saku aktif</p>
                  <p className="break-words text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                    {isBusiness
                      ? activeWorkspace?.name || 'Saku Bisnis'
                      : 'Pribadi'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="shrink-0"
                  onClick={() => void handleSwitchOrActivate()}
                >
                  <ArrowRightLeft className="h-4 w-4" />
                  {isBusiness
                    ? 'Pindah ke Pribadi'
                    : businessWorkspace
                      ? 'Pindah ke Bisnis'
                      : 'Aktifkan Bisnis'}
                </Button>
              </div>

              <div className="flex items-start justify-between gap-3 border-t border-border pt-4">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium">Sesi aktif</p>
                  <p className="break-words text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                    {demo
                      ? 'Mode Demo (data contoh lokal)'
                      : user?.email ?? 'Terhubung'}
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={handleLogout}
                  className="shrink-0 text-expense-foreground hover:bg-expense-muted"
                >
                  <LogOut className="h-4 w-4" />
                  {demo ? 'Keluar Demo' : 'Keluar'}
                </Button>
              </div>
            </CardContent>
          </Card>
        </FadeIn>

        <FadeIn>
          <GoogleSheetsCard />
        </FadeIn>
      </div>
    </div>
  )
}

function GoogleSheetsCard() {
  const { demo } = useAuth()
  const {
    activeWorkspace: ws,
    isBusiness,
    transactions,
    categories,
    overrides,
    loading,
    updateWorkspace,
  } = useFinanceData()
  const [busy, setBusy] = useState(false)
  const [gone, setGone] = useState(false)
  const [lastSync, setLastSync] = useState<string | null>(null)

  const sheetId = ws?.google_sheet_id ?? null
  const lastKey = `keuanganku-sheets-last-${ws?.id}`
  // select('*') tidak mengembalikan kolom ini bila migrasi 09 belum dijalankan.
  const migrationMissing = Boolean(ws) && !demo && !('google_sheet_id' in ws!)

  useEffect(() => {
    if (!demo && GOOGLE_CLIENT_ID) loadGoogleScript().catch(() => {})
  }, [demo])

  useEffect(() => {
    setGone(false)
    try {
      setLastSync(localStorage.getItem(lastKey))
    } catch {
      setLastSync(null)
    }
  }, [lastKey])

  const disabledReason = demo
    ? 'Tidak tersedia di mode demo.'
    : !GOOGLE_CLIENT_ID
      ? 'Belum diatur: VITE_GOOGLE_CLIENT_ID masih kosong.'
      : migrationMissing
        ? 'Jalankan dulu SQL migrasi 09 (google_sheets) di Supabase SQL Editor, lalu muat ulang halaman.'
        : null

  async function fetchBusiness(wsId: string): Promise<BusinessSheetData> {
    const [i, p, g] = await Promise.all([
      supabase.from('finance_items').select('*').eq('workspace_id', wsId),
      supabase.from('finance_purchase_orders').select('*').eq('workspace_id', wsId),
      supabase.from('finance_goods_receipts').select('*').eq('workspace_id', wsId),
    ])
    const err = i.error ?? p.error ?? g.error
    if (err) throw new Error(`Gagal mengambil data stok/pesanan: ${err.message}`)
    return {
      items: (i.data ?? []) as ProcItem[],
      pos: (p.data ?? []) as PurchaseOrder[],
      grns: (g.data ?? []) as GoodsReceipt[],
    }
  }

  // Dipanggil langsung dari klik: getToken() harus jalan sebelum await apa pun.
  function sync(createNew: boolean) {
    if (!ws) return
    const tokenPromise = getToken()
    setBusy(true)
    void (async () => {
      try {
        const token = await tokenPromise
        const tabs = buildSheetTabs({
          transactions,
          categories,
          overrides,
          business: isBusiness ? await fetchBusiness(ws.id) : undefined,
        })
        let id = createNew ? null : sheetId
        if (!id) {
          id = await createSpreadsheet(
            token,
            `KeuanganKu - ${ws.name}`,
            tabs.map((t) => t.title),
          )
          const err = await updateWorkspace(ws.id, { google_sheet_id: id })
          if (err) throw new Error(`Sheet dibuat, tapi ID-nya gagal disimpan: ${err}`)
        }
        await writeTabs(token, id, tabs)
        const now = new Date().toLocaleString('id-ID')
        try {
          localStorage.setItem(lastKey, now)
        } catch {
          /* abaikan */
        }
        setLastSync(now)
        setGone(false)
        toast.success(
          `Sinkron selesai: ${transactions.filter((t) => !t.voided_at).length} transaksi terkirim.`,
        )
      } catch (e) {
        if (e instanceof SheetsError && e.code === 'gone') {
          setGone(true)
          toast.error('Sheet tidak ditemukan atau sudah dihapus. Buat Sheet baru?')
        } else {
          toast.error(`Sinkron gagal. ${e instanceof Error ? e.message : ''}`)
        }
      } finally {
        setBusy(false)
      }
    })()
  }

  async function disconnect() {
    if (!ws) return
    setBusy(true)
    const err = await updateWorkspace(ws.id, { google_sheet_id: null })
    setBusy(false)
    if (err) {
      toast.error(err)
      return
    }
    forgetToken()
    try {
      localStorage.removeItem(lastKey)
    } catch {
      /* abaikan */
    }
    setLastSync(null)
    setGone(false)
    toast.success('Terputus. Sheet tetap ada di Google Drive Anda.')
  }

  const off = busy || loading || !ws
  const connected = Boolean(sheetId) && !disabledReason

  return (
    <Card className="h-full">
      <CardHeader className="flex-row items-start justify-between gap-2 space-y-0">
        <div className="space-y-1">
          <CardTitle className="flex items-center gap-2 text-base font-semibold">
            <FileSpreadsheet className="h-4 w-4 text-primary" />
            Sinkron ke Google Sheets
          </CardTitle>
          <CardDescription>
            Satu arah: data saku ini dikirim ke Sheets. Mengubah Sheet tidak
            mengubah aplikasi.
          </CardDescription>
        </div>
        {connected && !gone && (
          <Badge
            variant="outline"
            className="shrink-0 border-transparent bg-income-muted text-income-foreground"
          >
            Terhubung
          </Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-3">
        {disabledReason ? (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">{disabledReason}</span>
            <Button type="button" size="sm" className="shrink-0" disabled>
              Hubungkan
            </Button>
          </div>
        ) : gone ? (
          <>
            <p className="text-xs text-muted-foreground">
              Sheet lama tidak ditemukan (mungkin sudah dihapus). Buat Sheet
              baru untuk saku ini?
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={off} onClick={() => sync(true)}>
                <FileSpreadsheet className="h-4 w-4" />
                Buat Sheet baru
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={off}
                onClick={() => void disconnect()}
              >
                <Unlink className="h-4 w-4" />
                Putuskan
              </Button>
            </div>
          </>
        ) : connected ? (
          <>
            <p className="text-xs text-muted-foreground">
              {lastSync
                ? `Sinkron terakhir di perangkat ini: ${lastSync}`
                : 'Belum pernah sinkron dari perangkat ini.'}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" size="sm" disabled={off} onClick={() => sync(false)}>
                <RefreshCw className={busy ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
                {busy ? 'Menyinkronkan…' : 'Sinkron sekarang'}
              </Button>
              <Button variant="outline" size="sm" asChild>
                <a href={sheetUrl(sheetId!)} target="_blank" rel="noreferrer">
                  <ExternalLink className="h-4 w-4" />
                  Buka Sheet
                </a>
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={off}
                onClick={() => void disconnect()}
                className="text-expense-foreground hover:bg-expense-muted"
              >
                <Unlink className="h-4 w-4" />
                Putuskan
              </Button>
            </div>
          </>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              Belum terhubung. Sheet baru dibuat di Google Drive Anda.
            </span>
            <Button
              type="button"
              size="sm"
              className="shrink-0"
              disabled={off}
              onClick={() => sync(false)}
            >
              {busy ? 'Menghubungkan…' : 'Hubungkan'}
            </Button>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
