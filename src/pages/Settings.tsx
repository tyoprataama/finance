import { ArrowRightLeft, FileSpreadsheet, LogOut, Moon, Sun } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/context/AuthContext'
import { useTheme } from '@/context/ThemeContext'
import { useFinanceData } from '@/context/FinanceDataContext'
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
      toast.success('Pindah ke Buku Pribadi.')
      return
    }
    if (businessWorkspace) {
      switchBook('business')
      toast.success(`Pindah ke ${businessWorkspace.name}.`)
      return
    }
    const { error } = await activateBusiness({ name: 'Usaha Saya' })
    if (error) toast.error(error)
    else toast.success('Mode Bisnis diaktifkan.')
  }

  return (
    <div className="space-y-4">
      <FadeIn>
        <h1 className="hidden text-[22px] font-bold tracking-tight md:block">
          Pengaturan
        </h1>
      </FadeIn>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <FadeIn>
          <Card className="h-full">
            <CardHeader>
              <CardTitle className="text-base font-semibold">
                Tampilan &amp; Buku
              </CardTitle>
              <CardDescription>
                Atur tema warna aplikasi, buku aktif, dan sesi masuk Anda.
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
                  <p className="text-sm font-medium">Buku aktif</p>
                  <p className="break-words text-xs leading-snug text-muted-foreground [overflow-wrap:anywhere]">
                    {isBusiness
                      ? activeWorkspace?.name || 'Buku Bisnis'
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
          <Card className="h-full">
            <CardHeader className="flex-row items-start justify-between gap-2 space-y-0">
              <div className="space-y-1">
                <CardTitle className="flex items-center gap-2 text-base font-semibold">
                  <FileSpreadsheet className="h-4 w-4 text-primary" />
                  Sinkron ke Google Sheets
                </CardTitle>
                <CardDescription>
                  Satu arah dari aplikasi ke Sheets.
                </CardDescription>
              </div>
              <Badge
                variant="outline"
                className="border-transparent bg-warning-muted text-warning"
              >
                Segera hadir
              </Badge>
            </CardHeader>
            <CardContent>
              <div className="flex items-center justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  Belum terhubung
                </span>
                <Button type="button" variant="outline" size="sm" disabled>
                  Hubungkan
                </Button>
              </div>
            </CardContent>
          </Card>
        </FadeIn>
      </div>
    </div>
  )
}
