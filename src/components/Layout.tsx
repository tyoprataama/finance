import { useEffect, useState, type FormEvent } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  ArrowLeftRight,
  Tags,
  FileSpreadsheet,
  ReceiptText,
  Store,
  Settings,
  Plus,
  Menu,
  Wallet,
  Sun,
  Moon,
  LogOut,
  HelpCircle,
  Loader2,
  ClipboardList,
  BarChart3,
  Users,
  Package,
} from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '@/context/AuthContext'
import { useTheme } from '@/context/ThemeContext'
import {
  FinanceDataProvider,
  useFinanceData,
} from '@/context/FinanceDataContext'
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { HelpDialog } from '@/components/HelpDialog'
import TransactionForm from '@/components/TransactionForm'
import type { WorkspaceKind } from '@/types'

const PAGE_TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/transaksi': 'Transaksi',
  '/nota': 'Nota & Invoice',
  '/kategori': 'Kategori',
  '/usaha': 'Profil Usaha',
  '/pengadaan/ringkasan': 'Ringkasan',
  '/pengadaan': 'Pengadaan',
  '/vendor': 'Vendor',
  '/barang': 'Barang',
  '/impor-ekspor': 'Impor / Ekspor',
  '/pengaturan': 'Pengaturan',
}

function AppShellInner() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, demo, signOut, exitDemo } = useAuth()
  const { theme, toggle } = useTheme()
  const { toggleSidebar, setOpenMobile } = useSidebar()
  const {
    activeWorkspace,
    businessWorkspace,
    archivedBusinessWorkspace,
    isBusiness,
    activeCategories,
    noteSuggestions,
    switchBook,
    activateBusiness,
    addTransaction,
    wsLoading,
  } = useFinanceData()

  const [helpOpen, setHelpOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)
  const [bizSetupOpen, setBizSetupOpen] = useState(false)
  const [bizName, setBizName] = useState('')
  const [bizKind, setBizKind] = useState('')
  const [bizSaving, setBizSaving] = useState(false)
  const [bizErr, setBizErr] = useState<string | null>(null)

  // Arahkan keluar dari route khusus Bisnis bila kembali ke Pribadi
  useEffect(() => {
    // Saat saku masih dimuat, isBusiness belum bisa dipercaya (muat ulang halaman).
    if (
      !wsLoading &&
      !isBusiness &&
      (location.pathname.startsWith('/nota') ||
        location.pathname.startsWith('/usaha') ||
        location.pathname.startsWith('/pengadaan') ||
        location.pathname.startsWith('/vendor') ||
        location.pathname.startsWith('/barang'))
    ) {
      navigate('/', { replace: true })
    }
  }, [wsLoading, isBusiness, location.pathname, navigate])

  const ThemeIcon = theme === 'dark' ? Sun : Moon
  const pageTitle = PAGE_TITLES[location.pathname] ?? 'KeuanganKu'
  const contextLabel = isBusiness
    ? activeWorkspace?.name || 'Saku Bisnis'
    : 'Saku Pribadi'

  const navMain = isBusiness
    ? [
        { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
        { to: '/transaksi', label: 'Transaksi', icon: ArrowLeftRight, end: false },
        { to: '/nota', label: 'Nota & Invoice', icon: ReceiptText, end: false },
        { to: '/kategori', label: 'Kategori', icon: Tags, end: false },
        { to: '/usaha', label: 'Profil Usaha', icon: Store, end: false },
        {
          to: '/impor-ekspor',
          label: 'Impor / Ekspor',
          icon: FileSpreadsheet,
          end: false,
        },
      ]
    : [
        { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
        { to: '/transaksi', label: 'Transaksi', icon: ArrowLeftRight, end: false },
        { to: '/kategori', label: 'Kategori', icon: Tags, end: false },
        {
          to: '/impor-ekspor',
          label: 'Impor / Ekspor',
          icon: FileSpreadsheet,
          end: false,
        },
      ]

  const handleBookSwitch = (kind: string) => {
    const target = kind as WorkspaceKind
    if (target === 'personal') {
      switchBook('personal')
      setOpenMobile(false)
      navigate('/')
      return
    }
    if (businessWorkspace) {
      switchBook('business')
      setOpenMobile(false)
      navigate('/')
      return
    }
    setBizName(archivedBusinessWorkspace?.name ?? '')
    setBizKind(archivedBusinessWorkspace?.business_type ?? '')
    setBizErr(null)
    setBizSetupOpen(true)
  }

  const handleActivateBusiness = async (e: FormEvent) => {
    e.preventDefault()
    setBizErr(null)
    if (!bizName.trim()) {
      setBizErr('Nama usaha wajib diisi.')
      return
    }
    setBizSaving(true)
    const { error } = await activateBusiness({
      name: bizName.trim(),
      business_type: bizKind.trim() || null,
    })
    setBizSaving(false)
    if (error) {
      setBizErr(error)
      return
    }
    setBizSetupOpen(false)
    setOpenMobile(false)
    navigate('/')
    toast.success('Mode Bisnis diaktifkan.')
  }

  const handleLogout = () => {
    setOpenMobile(false)
    if (demo) exitDemo()
    else void signOut()
  }

  return (
    <>
      <Sidebar>
        <SidebarHeader className="space-y-2.5 border-b border-sidebar-border px-3 py-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-primary text-primary-foreground">
                <Wallet className="h-4 w-4" />
              </span>
              <span className="text-sm font-bold tracking-tight">
                KeuanganKu
              </span>
            </div>
            {demo && (
              <Badge
                variant="outline"
                className="border-transparent bg-warning-muted text-warning"
              >
                Mode Demo
              </Badge>
            )}
          </div>

          <Tabs
            value={isBusiness ? 'business' : 'personal'}
            onValueChange={handleBookSwitch}
            className="w-full"
          >
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="personal">Pribadi</TabsTrigger>
              <TabsTrigger value="business">Bisnis</TabsTrigger>
            </TabsList>
          </Tabs>

          <p className="truncate px-0.5 text-xs text-muted-foreground">
            {isBusiness
              ? activeWorkspace?.name || 'Saku Bisnis'
              : demo
                ? 'Keuangan pribadi'
                : user?.email ?? 'Keuangan pribadi'}
          </p>
        </SidebarHeader>

        <SidebarContent className="py-2">
          <SidebarGroup>
            <SidebarGroupLabel>Pembukuan</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {navMain.map((item) => {
                  const active = item.end
                    ? location.pathname === item.to
                    : location.pathname.startsWith(item.to)
                  return (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        onClick={() => setOpenMobile(false)}
                      >
                        <NavLink to={item.to} end={item.end}>
                          <item.icon className="h-4 w-4" />
                          <span>{item.label}</span>
                        </NavLink>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>

          {isBusiness && (
            <SidebarGroup>
              <SidebarGroupLabel>Pengadaan</SidebarGroupLabel>
              <SidebarGroupContent>
                <SidebarMenu>
                  {[
                    {
                      to: '/pengadaan/ringkasan',
                      label: 'Ringkasan',
                      icon: BarChart3,
                      end: true,
                    },
                    {
                      to: '/pengadaan',
                      label: 'Pengadaan',
                      icon: ClipboardList,
                      end: true,
                    },
                    { to: '/vendor', label: 'Vendor', icon: Users, end: false },
                    { to: '/barang', label: 'Barang', icon: Package, end: false },
                  ].map((item) => {
                    const active = item.end
                      ? location.pathname === item.to
                      : location.pathname.startsWith(item.to)
                    return (
                      <SidebarMenuItem key={item.to}>
                        <SidebarMenuButton
                          asChild
                          isActive={active}
                          onClick={() => setOpenMobile(false)}
                        >
                          <NavLink to={item.to} end={item.end}>
                            <item.icon className="h-4 w-4" />
                            <span>{item.label}</span>
                          </NavLink>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    )
                  })}
                </SidebarMenu>
              </SidebarGroupContent>
            </SidebarGroup>
          )}

          <SidebarGroup>
            <SidebarGroupLabel>Lainnya</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    asChild
                    isActive={location.pathname.startsWith('/pengaturan')}
                    onClick={() => setOpenMobile(false)}
                  >
                    <NavLink to="/pengaturan">
                      <Settings className="h-4 w-4" />
                      <span>Pengaturan</span>
                    </NavLink>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>

        <SidebarFooter className="border-t border-sidebar-border p-2">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={toggle}>
                <ThemeIcon className="h-4 w-4" />
                <span>{theme === 'dark' ? 'Mode Terang' : 'Mode Gelap'}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton onClick={handleLogout}>
                <LogOut className="h-4 w-4 text-expense-foreground" />
                <span>{demo ? 'Keluar Demo' : 'Keluar'}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>

      <SidebarInset className="min-w-0 bg-main-grid">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 backdrop-blur md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger
              className="h-10 w-10 md:hidden"
              aria-label="Buka menu"
            />
            <span className="hidden truncate text-sm font-medium text-muted-foreground md:inline">
              {contextLabel}
            </span>
            <h1 className="truncate text-base font-bold md:hidden">
              {pageTitle}
            </h1>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={() => setHelpOpen(true)}
              aria-label="Panduan singkat"
            >
              <HelpCircle className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={toggle}
              aria-label="Ganti tema"
            >
              <ThemeIcon className="h-4 w-4" />
            </Button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-content flex-1 px-3 py-4 pb-24 md:px-6 md:py-6 md:pb-8">
          <Outlet />
        </main>

        {/* Bottom navigation mobile (5 item) */}
        <nav
          aria-label="Navigasi cepat mobile"
          className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-5 items-center border-t border-border bg-card px-1 md:hidden"
        >
          <Button
            type="button"
            variant="ghost"
            onClick={() => navigate('/')}
            className={`h-12 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium leading-tight ${
              location.pathname === '/'
                ? 'font-bold text-primary'
                : 'text-muted-foreground'
            }`}
          >
            <LayoutDashboard className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Dashboard</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            onClick={() => navigate('/transaksi')}
            className={`h-12 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium leading-tight ${
              location.pathname.startsWith('/transaksi')
                ? 'font-bold text-primary'
                : 'text-muted-foreground'
            }`}
          >
            <ArrowLeftRight className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Transaksi</span>
          </Button>

          <Button
            type="button"
            variant="default"
            onClick={() => setQuickAddOpen(true)}
            className="mx-1 h-11 flex-col gap-0.5 bg-cta px-1 py-1 text-[11px] font-semibold leading-tight text-cta-foreground hover:bg-cta/90"
          >
            <Plus className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Catat</span>
          </Button>

          {isBusiness ? (
            <Button
              type="button"
              variant="ghost"
              onClick={() => navigate('/nota')}
              className={`h-12 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium leading-tight ${
                location.pathname.startsWith('/nota')
                  ? 'font-bold text-primary'
                  : 'text-muted-foreground'
              }`}
            >
              <ReceiptText className="h-4 w-4 shrink-0" />
              <span className="max-w-full truncate">Nota</span>
            </Button>
          ) : (
            <Button
              type="button"
              variant="ghost"
              onClick={() => navigate('/kategori')}
              className={`h-12 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium leading-tight ${
                location.pathname.startsWith('/kategori')
                  ? 'font-bold text-primary'
                  : 'text-muted-foreground'
              }`}
            >
              <Tags className="h-4 w-4 shrink-0" />
              <span className="max-w-full truncate">Kategori</span>
            </Button>
          )}

          <Button
            type="button"
            variant="ghost"
            onClick={toggleSidebar}
            className="h-12 flex-col gap-0.5 rounded-lg px-1 py-1 text-[11px] font-medium leading-tight text-muted-foreground"
          >
            <Menu className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Menu</span>
          </Button>
        </nav>
      </SidebarInset>

      <HelpDialog open={helpOpen} onOpenChange={setHelpOpen} />

      <Dialog open={quickAddOpen} onOpenChange={setQuickAddOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Tambah Transaksi</DialogTitle>
            <DialogDescription>
              Saku aktif: <b>{contextLabel}</b>
            </DialogDescription>
          </DialogHeader>
          <TransactionForm
            categories={activeCategories}
            isBusiness={isBusiness}
            noteSuggestions={noteSuggestions}
            onSubmit={addTransaction}
            onDone={() => {
              setQuickAddOpen(false)
              toast.success('Transaksi ditambahkan.')
            }}
          />
        </DialogContent>
      </Dialog>

      <Dialog open={bizSetupOpen} onOpenChange={setBizSetupOpen}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>
              {archivedBusinessWorkspace
                ? 'Aktifkan Kembali Mode Bisnis'
                : 'Aktifkan Mode Bisnis'}
            </DialogTitle>
            <DialogDescription>
              {archivedBusinessWorkspace
                ? 'Saku bisnis sebelumnya tersimpan aman. Aktifkan lagi untuk melanjutkan.'
                : 'Pembukuan usaha, nota, dan invoice akan dipisah dari saku pribadi.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={handleActivateBusiness} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="biz-setup-name">Nama usaha</Label>
              <Input
                id="biz-setup-name"
                value={bizName}
                onChange={(e) => setBizName(e.target.value)}
                placeholder="mis. Toko Maju Jaya"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="biz-setup-kind">Jenis usaha (opsional)</Label>
              <Input
                id="biz-setup-kind"
                value={bizKind}
                onChange={(e) => setBizKind(e.target.value)}
                placeholder="mis. Pertanian / Retail / Jasa"
              />
            </div>
            {bizErr && (
              <p className="rounded-md bg-expense-muted px-3 py-2 text-xs font-medium text-expense-foreground">
                {bizErr}
              </p>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setBizSetupOpen(false)}
              >
                Batal
              </Button>
              <Button type="submit" disabled={bizSaving}>
                {bizSaving && <Loader2 className="h-4 w-4 animate-spin" />}
                {archivedBusinessWorkspace ? 'Pulihkan Saku Bisnis' : 'Aktifkan'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

export default function Layout() {
  return (
    <FinanceDataProvider>
      <SidebarProvider>
        <AppShellInner />
      </SidebarProvider>
    </FinanceDataProvider>
  )
}
