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

function Protected({ children }: { children: JSX.Element }) {
  const { session, demo, loading } = useAuth()
  if (loading) return <AppShellSkeleton />
  if (!session && !demo) return <Navigate to="/login" replace />
  return children
}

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
            <Route
              path="/"
              element={
                <Protected>
                  <Layout />
                </Protected>
              }
            >
              <Route index element={<Dashboard />} />
              <Route path="transaksi" element={<TransactionsPage />} />
              <Route path="nota" element={<ReceiptsPage />} />
              <Route path="kategori" element={<CategoriesPage />} />
              <Route path="usaha" element={<BusinessProfilePage />} />
              <Route path="pengadaan" element={<ProcurementPage />} />
              <Route
                path="pengadaan/ringkasan"
                element={<ProcurementSummaryPage />}
              />
              <Route path="vendor" element={<VendorsPage />} />
              <Route path="barang" element={<ItemsPage />} />
              <Route path="impor-ekspor" element={<ImportExportPage />} />
              <Route path="pengaturan" element={<SettingsPage />} />
            </Route>
          </>
        ) : (
          <>
            <Route path="/" element={<Beranda />} />
            <Route path="/login" element={<Login />} />
            <Route path="/transaksi" element={<Navigate to="/login" replace />} />
            <Route path="/nota" element={<Navigate to="/login" replace />} />
            <Route path="/kategori" element={<Navigate to="/login" replace />} />
            <Route path="/usaha" element={<Navigate to="/login" replace />} />
            <Route path="/pengadaan" element={<Navigate to="/login" replace />} />
            <Route
              path="/pengadaan/ringkasan"
              element={<Navigate to="/login" replace />}
            />
            <Route path="/vendor" element={<Navigate to="/login" replace />} />
            <Route path="/barang" element={<Navigate to="/login" replace />} />
            <Route
              path="/impor-ekspor"
              element={<Navigate to="/login" replace />}
            />
            <Route path="/pengaturan" element={<Navigate to="/login" replace />} />
          </>
        )}
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
      <Toaster position="bottom-right" />
    </MotionConfig>
  )
}
