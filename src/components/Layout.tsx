import { useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  LayoutDashboard,
  ArrowLeftRight,
  Tags,
  FileSpreadsheet,
  Settings,
  Plus,
  Menu,
  Wallet,
  Sun,
  Moon,
  LogOut,
  HelpCircle,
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { HelpDialog } from '@/components/HelpDialog'
import TransactionForm from '@/components/TransactionForm'

const NAV_MAIN = [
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

const NAV_OTHER = [
  { to: '/pengaturan', label: 'Pengaturan', icon: Settings, end: false },
]

const PAGE_TITLES: Record<string, string> = {
  '/': 'Dashboard',
  '/transaksi': 'Transaksi',
  '/kategori': 'Kategori',
  '/impor-ekspor': 'Impor / Ekspor',
  '/pengaturan': 'Pengaturan',
}

function AppShellInner() {
  const location = useLocation()
  const navigate = useNavigate()
  const { user, demo, signOut, exitDemo } = useAuth()
  const { theme, toggle } = useTheme()
  const { toggleSidebar, setOpenMobile } = useSidebar()
  const { categories, noteSuggestions, addTransaction } = useFinanceData()

  const [helpOpen, setHelpOpen] = useState(false)
  const [quickAddOpen, setQuickAddOpen] = useState(false)

  const ThemeIcon = theme === 'dark' ? Sun : Moon
  const pageTitle = PAGE_TITLES[location.pathname] ?? 'KeuanganKu'
  const contextLabel = demo ? 'Mode Demo' : user?.email ?? 'KeuanganKu'

  const handleLogout = () => {
    setOpenMobile(false)
    if (demo) exitDemo()
    else void signOut()
  }

  return (
    <>
      <Sidebar>
        <SidebarHeader className="border-b border-sidebar-border px-3 py-3">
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
          <p className="truncate px-0.5 text-xs text-muted-foreground">
            {demo ? 'Data simulasi lokal' : user?.email ?? 'Buku Pribadi'}
          </p>
        </SidebarHeader>

        <SidebarContent className="py-2">
          <SidebarGroup>
            <SidebarGroupLabel>Pembukuan</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV_MAIN.map((item) => {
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

          <SidebarGroup>
            <SidebarGroupLabel>Lainnya</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {NAV_OTHER.map((item) => {
                  const active = location.pathname.startsWith(item.to)
                  return (
                    <SidebarMenuItem key={item.to}>
                      <SidebarMenuButton
                        asChild
                        isActive={active}
                        onClick={() => setOpenMobile(false)}
                      >
                        <NavLink to={item.to}>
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

      <SidebarInset className="min-w-0">
        <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 backdrop-blur md:px-6">
          <div className="flex min-w-0 items-center gap-2">
            <SidebarTrigger
              className="h-11 w-11 md:hidden"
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
              className="h-11 w-11 md:h-9 md:w-9"
              onClick={() => setHelpOpen(true)}
              aria-label="Panduan singkat"
            >
              <HelpCircle className="h-4 w-4" />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="icon"
              className="h-11 w-11 md:h-9 md:w-9"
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

        {/* Bottom navigation mobile (5 item sesuai mockup v4) */}
        <nav
          aria-label="Navigasi cepat mobile"
          className="fixed inset-x-0 bottom-0 z-40 grid h-16 grid-cols-5 items-center border-t border-border bg-card px-1 md:hidden"
        >
          <Button
            type="button"
            variant="ghost"
            onClick={() => navigate('/')}
            className={`h-12 flex-col gap-0.5 px-1 py-1 text-[11px] leading-tight font-medium ${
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
            className={`h-12 flex-col gap-0.5 px-1 py-1 text-[11px] leading-tight font-medium ${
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
            variant="ghost"
            onClick={() => setQuickAddOpen(true)}
            className="h-12 flex-col gap-0.5 px-1 py-1 text-[11px] leading-tight font-medium text-foreground"
          >
            <Plus className="h-4 w-4 shrink-0 text-primary" />
            <span className="max-w-full truncate">Catat</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            onClick={() => navigate('/kategori')}
            className={`h-12 flex-col gap-0.5 px-1 py-1 text-[11px] leading-tight font-medium ${
              location.pathname.startsWith('/kategori')
                ? 'font-bold text-primary'
                : 'text-muted-foreground'
            }`}
          >
            <Tags className="h-4 w-4 shrink-0" />
            <span className="max-w-full truncate">Kategori</span>
          </Button>

          <Button
            type="button"
            variant="ghost"
            onClick={toggleSidebar}
            className="h-12 flex-col gap-0.5 px-1 py-1 text-[11px] leading-tight font-medium text-muted-foreground"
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
              Catat pemasukan atau pengeluaran baru.
            </DialogDescription>
          </DialogHeader>
          <TransactionForm
            categories={categories}
            noteSuggestions={noteSuggestions}
            onSubmit={addTransaction}
            onDone={() => {
              setQuickAddOpen(false)
              toast.success('Transaksi ditambahkan.')
            }}
          />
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
