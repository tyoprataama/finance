import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useWorkspaces } from '@/hooks/useWorkspaces'
import { useTransactions } from '@/hooks/useTransactions'
import { useCategories } from '@/hooks/useCategories'
import { useOpeningBalances } from '@/hooks/useOpeningBalances'
import { useReceipts } from '@/hooks/useReceipts'
import { usePoPaymentLinks } from '@/hooks/useProcurement'
import type { ReceiptInput, TxType } from '@/types'

type FinanceDataContextValue = ReturnType<typeof useFinanceDataStore>

function useFinanceDataStore() {
  const ws = useWorkspaces()
  const activeWsId = ws.activeWorkspace?.id
  const isBusiness = ws.isBusiness

  const tx = useTransactions(activeWsId)
  const cat = useCategories(activeWsId)
  const open = useOpeningBalances(activeWsId)
  const rec = useReceipts(activeWsId, isBusiness)
  const poLinks = usePoPaymentLinks(activeWsId, isBusiness)

  // Transaksi & kategori aktif (mengecualikan yang voided / archived)
  const activeTransactions = useMemo(
    () => tx.transactions.filter((t) => !t.voided_at),
    [tx.transactions],
  )
  const activeCategories = useMemo(
    () => cat.categories.filter((c) => !c.archived_at),
    [cat.categories],
  )

  const noteSuggestions = useMemo<Record<TxType, string[]>>(() => {
    const freq: Record<TxType, Map<string, number>> = {
      income: new Map(),
      expense: new Map(),
    }
    activeTransactions.forEach((t) => {
      const n = t.note?.trim()
      if (!n) return
      const m = freq[t.type]
      m.set(n, (m.get(n) ?? 0) + 1)
    })
    const byFreq = (m: Map<string, number>) =>
      [...m.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n)
    return { income: byFreq(freq.income), expense: byFreq(freq.expense) }
  }, [activeTransactions])

  const reloadAll = async () => {
    await Promise.all([
      ws.reload(),
      tx.reload(),
      cat.reload(),
      open.reload(),
      rec.reload(),
      poLinks.reload(),
    ])
  }

  const reloadTransactions = async () => {
    await Promise.all([tx.reload(), poLinks.reload()])
  }

  // Pembungkus aksi agar perubahan berantai langsung menyegarkan daftar nota, pembayaran PO & transaksi
  const voidTransaction = async (id: string, reason: string) => {
    const err = await tx.voidTransaction(id, reason)
    if (!err && isBusiness) {
      await Promise.all([rec.reload(), poLinks.reload()])
    }
    return err
  }

  const createReceipt = async (input: ReceiptInput) => {
    const res = await rec.createReceipt(input)
    if (!res.error && input.status === 'paid') await tx.reload()
    return res
  }

  const markReceiptPaid = async (id: string) => {
    const err = await rec.markReceiptPaid(id)
    if (!err) await tx.reload()
    return err
  }

  const voidReceipt = async (id: string, reason: string) => {
    const err = await rec.voidReceipt(id, reason)
    if (!err) await tx.reload()
    return err
  }

  return {
    // Workspaces
    workspaces: ws.workspaces,
    personalWorkspace: ws.personalWorkspace,
    businessWorkspace: ws.businessWorkspace,
    archivedBusinessWorkspace: ws.archivedBusinessWorkspace,
    activeWorkspace: ws.activeWorkspace,
    isBusiness,
    wsLoading: ws.loading,
    switchBook: ws.switchBook,
    activateBusiness: ws.activateBusiness,
    updateWorkspace: ws.updateWorkspace,
    archiveBusiness: ws.archiveBusiness,

    // Transactions
    transactions: tx.transactions,
    activeTransactions,
    txLoading: tx.loading,
    txError: tx.error,
    reloadTransactions,
    addTransaction: tx.addTransaction,
    addTransactionWithId: tx.addTransactionWithId,
    updateTransaction: tx.updateTransaction,
    voidTransaction,

    // Categories
    categories: cat.categories,
    activeCategories,
    catLoading: cat.loading,
    catError: cat.error,
    reloadCategories: cat.reload,
    addCategory: cat.addCategory,
    updateCategory: cat.updateCategory,
    archiveCategory: cat.archiveCategory,
    restoreCategory: cat.restoreCategory,

    // Openings
    overrides: open.overrides,
    openingLoading: open.loading,
    openingError: open.error,
    setOverride: open.setOverride,

    // Receipts & PO payment links
    receipts: rec.receipts,
    receiptStockItems: rec.stockItems,
    receiptStockNotice: rec.stockNotice,
    receiptsLoading: rec.loading,
    receiptsError: rec.error,
    reloadReceipts: rec.reload,
    poByTxId: poLinks.poByTxId,
    createReceipt,
    markReceiptPaid,
    voidReceipt,

    noteSuggestions,
    loading: ws.loading || tx.loading || cat.loading || open.loading,
    error: ws.error ?? tx.error ?? cat.error ?? open.error,
    reloadAll,
  }
}

const FinanceDataContext = createContext<FinanceDataContextValue | undefined>(
  undefined,
)

export function FinanceDataProvider({ children }: { children: ReactNode }) {
  const store = useFinanceDataStore()
  return (
    <FinanceDataContext.Provider value={store}>
      {children}
    </FinanceDataContext.Provider>
  )
}

// eslint-disable-next-line react-refresh/only-export-components
export function useFinanceData(): FinanceDataContextValue {
  const ctx = useContext(FinanceDataContext)
  if (!ctx) {
    throw new Error(
      'useFinanceData harus dipakai di dalam <FinanceDataProvider>',
    )
  }
  return ctx
}
