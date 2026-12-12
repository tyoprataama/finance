import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useTransactions } from '@/hooks/useTransactions'
import { useCategories } from '@/hooks/useCategories'
import { useOpeningBalances } from '@/hooks/useOpeningBalances'
import type { TxType } from '@/types'

type FinanceDataContextValue = ReturnType<typeof useFinanceDataStore>

function useFinanceDataStore() {
  const tx = useTransactions()
  const cat = useCategories()
  const open = useOpeningBalances()

  const noteSuggestions = useMemo<Record<TxType, string[]>>(() => {
    const freq: Record<TxType, Map<string, number>> = {
      income: new Map(),
      expense: new Map(),
    }
    tx.transactions.forEach((t) => {
      const n = t.note?.trim()
      if (!n) return
      const m = freq[t.type]
      m.set(n, (m.get(n) ?? 0) + 1)
    })
    const byFreq = (m: Map<string, number>) =>
      [...m.entries()].sort((a, b) => b[1] - a[1]).map(([n]) => n)
    return { income: byFreq(freq.income), expense: byFreq(freq.expense) }
  }, [tx.transactions])

  const reloadAll = async () => {
    await Promise.all([tx.reload(), cat.reload(), open.reload()])
  }

  return {
    transactions: tx.transactions,
    txLoading: tx.loading,
    txError: tx.error,
    reloadTransactions: tx.reload,
    addTransaction: tx.addTransaction,
    addTransactionWithId: tx.addTransactionWithId,
    updateTransaction: tx.updateTransaction,
    deleteTransaction: tx.deleteTransaction,
    categories: cat.categories,
    catLoading: cat.loading,
    catError: cat.error,
    reloadCategories: cat.reload,
    addCategory: cat.addCategory,
    updateCategory: cat.updateCategory,
    deleteCategory: cat.deleteCategory,
    overrides: open.overrides,
    openingLoading: open.loading,
    openingError: open.error,
    setOverride: open.setOverride,
    noteSuggestions,
    loading: tx.loading || cat.loading || open.loading,
    error: tx.error ?? cat.error ?? open.error,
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
