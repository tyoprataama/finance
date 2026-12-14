import { useCallback, useEffect, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import type { Category, CategoryInput } from '@/types'
import { useAuth } from '@/context/AuthContext'
import {
  DEMO_PERSONAL_WS_ID,
  demoAddCategory,
  demoArchiveCategory,
  demoRestoreCategory,
  demoUpdateCategory,
  getDemoCategories,
  subscribeDemo,
} from '@/lib/demo'

export function useCategories(workspaceId: string | undefined) {
  const { user, demo } = useAuth()
  const wsId = workspaceId ?? (demo ? DEMO_PERSONAL_WS_ID : undefined)
  const [categories, setCategories] = useState<Category[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const loadedWsRef = useRef<string | null>(null)

  const load = useCallback(async () => {
    if (!wsId) {
      setCategories([])
      setLoading(false)
      return
    }
    if (demo) {
      setCategories(getDemoCategories(wsId))
      setError(null)
      loadedWsRef.current = wsId
      setLoading(false)
      return
    }
    if (!user) {
      setLoading(false)
      return
    }
    setError(null)
    if (loadedWsRef.current !== wsId) setLoading(true)

    const { data, error: err } = await supabase
      .from('finance_categories')
      .select('*')
      .eq('workspace_id', wsId)
      .order('type', { ascending: true })
      .order('created_at', { ascending: true })
    if (err) {
      setError(err.message)
    } else {
      setCategories((data ?? []) as Category[])
      loadedWsRef.current = wsId
    }
    setLoading(false)
  }, [user, demo, wsId])

  useEffect(() => {
    void load()
    if (demo && wsId) {
      return subscribeDemo(() => setCategories(getDemoCategories(wsId)))
    }
  }, [load, demo, wsId])

  async function addCategory(input: CategoryInput): Promise<string | null> {
    if (!wsId) return 'Saku belum siap'
    if (demo) {
      demoAddCategory(input, wsId)
      return null
    }
    if (!user) return 'Belum login'
    const { error: err } = await supabase.from('finance_categories').insert({
      user_id: user.id,
      workspace_id: wsId,
      name: input.name,
      type: input.type,
      color: input.color,
      icon: input.icon ?? null,
    })
    if (err) return err.message
    await load()
    return null
  }

  async function updateCategory(
    id: string,
    patch: Partial<CategoryInput>,
  ): Promise<string | null> {
    if (demo) {
      demoUpdateCategory(id, patch)
      return null
    }
    const { error: err } = await supabase
      .from('finance_categories')
      .update(patch)
      .eq('id', id)
    if (err) return err.message
    await load()
    return null
  }

  async function archiveCategory(id: string): Promise<string | null> {
    if (demo) {
      demoArchiveCategory(id)
      return null
    }
    const { error: err } = await supabase
      .from('finance_categories')
      .update({ archived_at: new Date().toISOString() })
      .eq('id', id)
    if (err) return err.message
    await load()
    return null
  }

  async function restoreCategory(id: string): Promise<string | null> {
    if (demo) {
      demoRestoreCategory(id)
      return null
    }
    const { error: err } = await supabase
      .from('finance_categories')
      .update({ archived_at: null })
      .eq('id', id)
    if (err) return err.message
    await load()
    return null
  }

  return {
    categories,
    loading,
    error,
    reload: load,
    addCategory,
    updateCategory,
    archiveCategory,
    restoreCategory,
  }
}
