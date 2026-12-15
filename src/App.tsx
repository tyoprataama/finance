import type { JSX } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { MotionConfig } from 'framer-motion'
import { useAuth } from '@/context/AuthContext'
import { Toaster } from '@/components/ui/sonner'
import { AppShellSkeleton } from '@/components/PageSkeletons'
import Layout from '@/components/Layout'
import Beranda from '@/pages/Beranda'
import Login from '@/pages/Login'
import Dashboard from '@/pages/Dashboard'
import TransactionsPage from '@/pages/Transactions'
import CategoriesPage from '@/pages/Categories'
import ImportExportPage from '@/pages/ImportExport'
import ReceiptsPage from '@/pages/Receipts'
import BusinessProfilePage from '@/pages/BusinessProfile'
import VendorsPage from '@/pages/Vendors'
import ItemsPage from '@/pages/Items'
import ProcurementPage from '@/pages/Procurement'
import ProcurementSummaryPage from '@/pages/ProcurementSummary'
import SettingsPage from '@/pages/Settings'
import NotFoundPage from '@/pages/NotFound'

// Satu daftar untuk dua kondisi: sudah masuk → halaman, belum → /login.
const appPages: Array<[path: string, page: JSX.Element]> = [
  ['transaksi', <TransactionsPage />],
  ['nota', <ReceiptsPage />],
  ['kategori', <CategoriesPage />],
  ['usaha', <BusinessProfilePage />],
  ['pengadaan', <ProcurementPage />],
  ['pengadaan/ringkasan', <ProcurementSummaryPage />],
  ['vendor', <VendorsPage />],
  ['barang', <ItemsPage />],
  ['impor-ekspor', <ImportExportPage />],
  ['pengaturan', <SettingsPage />],
]

export default function App() {
  const { session, demo, loading } = useAuth()

  if (loading) {
    return (
      <MotionConfig reducedMotion="user">
        <AppShellSkeleton />
      </MotionConfig>
    )
  }

  const authed = Boolean(session) || demo

  return (
    <MotionConfig reducedMotion="user">
      <Routes>
        {authed ? (
          <>
            <Route path="/login" element={<Navigate to="/" replace />} />
            <Route path="/" element={<Layout />}>
              <Route index element={<Dashboard />} />
              {appPages.map(([path, page]) => (
                <Route key={path} path={path} element={page} />
              ))}
            </Route>
          </>
        ) : (
          <>
            <Route path="/" element={<Beranda />} />
            <Route path="/login" element={<Login />} />
            {appPages.map(([path]) => (
              <Route
                key={path}
                path={path}
                element={<Navigate to="/login" replace />}
              />
            ))}
          </>
        )}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <Toaster position="bottom-right" />
    </MotionConfig>
  )
}
