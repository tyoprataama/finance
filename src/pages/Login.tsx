import { useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { Wallet, Loader2, Eye, Sun, Moon } from 'lucide-react'
import { motion } from 'framer-motion'
import { ALLOW_SIGNUP, useAuth } from '@/context/AuthContext'
import { useTheme } from '@/context/ThemeContext'
import { isSupabaseConfigured } from '@/lib/supabase'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Separator } from '@/components/ui/separator'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'

type AuthMode = 'signin' | 'signup'

export default function Login() {
  const { signIn, signUp, enterDemo } = useAuth()
  const { theme, toggle } = useTheme()
  const ThemeIcon = theme === 'dark' ? Sun : Moon

  const [mode, setMode] = useState<AuthMode>('signin')
  const activeMode: AuthMode = ALLOW_SIGNUP ? mode : 'signin'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)

  async function handleSubmit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    setNotice(null)
    if (!isSupabaseConfigured) {
      setError(
        'Supabase belum dikonfigurasi. Isi file .env dulu, atau klik "Coba Mode Demo" di bawah.',
      )
      return
    }
    setLoading(true)
    if (!ALLOW_SIGNUP || activeMode === 'signin') {
      const { error: err } = await signIn(email.trim(), password)
      if (err) setError(err)
    } else {
      const { error: err } = await signUp(email.trim(), password)
      if (err) setError(err)
      else {
        setNotice(
          'Pendaftaran berhasil. Periksa email Anda untuk verifikasi bila diminta, lalu masuk.',
        )
      }
    }
    setLoading(false)
  }

  return (
    <div className="grid min-h-screen place-items-center bg-background px-4 py-8 text-foreground">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
        className="w-full max-w-[390px]"
      >
        <Card className="space-y-5 p-6">
          <div className="flex items-center justify-between gap-3">
            <Link
              to="/"
              className="flex items-center gap-2 rounded-md focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              aria-label="Kembali ke beranda KeuanganKu"
            >
              <span className="grid h-7 w-7 place-items-center rounded-md bg-primary text-primary-foreground">
                <Wallet className="h-4 w-4" />
              </span>
              <span className="text-sm font-bold tracking-tight">
                KeuanganKu
              </span>
            </Link>
            <Button
              type="button"
              variant="outline"
              size="icon"
              onClick={toggle}
              aria-label={theme === 'dark' ? 'Mode terang' : 'Mode gelap'}
            >
              <ThemeIcon className="h-4 w-4" />
            </Button>
          </div>

          <div className="space-y-1">
            <h1 className="text-[22px] font-bold leading-tight">
              {activeMode === 'signin'
                ? 'Masuk ke KeuanganKu'
                : 'Daftar Akun Baru'}
            </h1>
            <p className="text-xs text-muted-foreground">
              Pencatat pemasukan, pengeluaran, kategori, dan arus kas pribadi.
            </p>
          </div>

          {ALLOW_SIGNUP && (
            <Tabs
              value={mode}
              onValueChange={(v) => {
                setMode(v as AuthMode)
                setError(null)
                setNotice(null)
              }}
              className="w-full"
            >
              <TabsList className="grid w-full grid-cols-2">
                <TabsTrigger value="signin">Masuk</TabsTrigger>
                <TabsTrigger value="signup">Daftar</TabsTrigger>
              </TabsList>
            </Tabs>
          )}

          {!isSupabaseConfigured && (
            <div className="rounded-md bg-secondary px-3 py-2.5 text-xs text-secondary-foreground">
              Supabase belum dikonfigurasi. Anda tetap bisa mencoba semua
              tampilan lewat <b>Mode Demo</b> di bawah.
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="login-email">Email</Label>
              <Input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="nama@email.com"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="login-pass">Kata sandi</Label>
              <Input
                id="login-pass"
                type="password"
                required
                minLength={6}
                autoComplete={
                  activeMode === 'signin' ? 'current-password' : 'new-password'
                }
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimal 6 karakter"
              />
            </div>

            {error && (
              <p className="rounded-md bg-expense-muted px-3 py-2 text-xs font-medium text-expense-foreground">
                {error}
              </p>
            )}
            {notice && (
              <p className="rounded-md bg-income-muted px-3 py-2 text-xs font-medium text-income-foreground">
                {notice}
              </p>
            )}

            <Button type="submit" disabled={loading} className="w-full">
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {activeMode === 'signin' ? 'Masuk' : 'Daftar'}
            </Button>
          </form>

          <div className="flex items-center gap-3 text-xs text-muted-foreground">
            <Separator className="flex-1" />
            <span>atau</span>
            <Separator className="flex-1" />
          </div>

          <div className="space-y-2">
            <Button
              type="button"
              variant="outline"
              onClick={enterDemo}
              className="w-full"
            >
              <Eye className="h-4 w-4" />
              Coba Mode Demo
            </Button>
            <p className="text-center text-xs text-muted-foreground">
              Mode Demo memakai data contoh di tab ini dan tidak menyimpan ke
              database.
            </p>
          </div>
        </Card>
      </motion.div>
    </div>
  )
}
