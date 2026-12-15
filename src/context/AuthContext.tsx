import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { useNavigate } from 'react-router-dom'
import type { Session, User } from '@supabase/supabase-js'
import { supabase } from '../lib/supabase'
import { isDemoMode, setDemoFlag } from '../lib/demo'

export const ALLOW_SIGNUP: boolean = false

interface AuthResult {
  error: string | null
}

interface AuthContextValue {
  session: Session | null
  user: User | null
  loading: boolean
  demo: boolean
  signIn: (email: string, password: string) => Promise<AuthResult>
  signUp: (email: string, password: string) => Promise<AuthResult>
  signOut: () => Promise<void>
  enterDemo: () => void
  exitDemo: () => void
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined)

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(true)
  const [demo, setDemo] = useState<boolean>(() => isDemoMode())
  const navigate = useNavigate()

  useEffect(() => {
    supabase.auth
      .getSession()
      .then(({ data }) => setSession(data.session))
      .finally(() => setLoading(false))

    const { data: sub } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next)
    })
    return () => sub.subscription.unsubscribe()
  }, [])

  async function signIn(email: string, password: string): Promise<AuthResult> {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    return { error: error?.message ?? null }
  }

  async function signUp(email: string, password: string): Promise<AuthResult> {
    if (!ALLOW_SIGNUP) {
      return { error: 'Pendaftaran akun baru sedang dinonaktifkan.' }
    }
    const { error } = await supabase.auth.signUp({ email, password })
    return { error: error?.message ?? null }
  }

  function enterDemo(): void {
    setDemoFlag(true)
    setDemo(true)
  }

  // Ke beranda dulu: kalau tetap di /pengadaan dsb, rute tamu mengalihkan ke /login.
  function exitDemo(): void {
    navigate('/', { replace: true })
    setDemoFlag(false)
    setDemo(false)
  }

  async function signOut(): Promise<void> {
    setDemoFlag(false)
    setDemo(false)
    await supabase.auth.signOut()
  }

  const value = useMemo<AuthContextValue>(
    () => ({
      session,
      user: session?.user ?? null,
      loading,
      demo,
      signIn,
      signUp,
      signOut,
      enterDemo,
      exitDemo,
    }),
    [session, loading, demo],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth harus dipakai di dalam <AuthProvider>')
  return ctx
}
