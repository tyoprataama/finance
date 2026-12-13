import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { useAuth } from '@/context/AuthContext'
import type { Workspace, WorkspaceKind, WorkspaceUpdateInput } from '@/types'
import {
  DEFAULT_PO_NUMBER_FORMAT,
  validatePoNumberFormat,
} from '@/utils/procurement'
import {
  DEMO_PERSONAL_WS_ID,
  demoActivateBusiness,
  demoArchiveWorkspace,
  demoUpdateWorkspace,
  getDemoWorkspaces,
  subscribeDemo,
} from '@/lib/demo'

const ACTIVE_WS_KEY = 'keuanganku-active-ws'

function getSavedWorkspaceId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_WS_KEY)
  } catch {
    return null
  }
}

function saveWorkspaceId(id: string): void {
  try {
    localStorage.setItem(ACTIVE_WS_KEY, id)
  } catch {
    /* ignore */
  }
}

export function useWorkspaces() {
  const { user, demo } = useAuth()
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [activeId, setActiveId] = useState<string>(
    () => getSavedWorkspaceId() ?? DEMO_PERSONAL_WS_ID,
  )
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const hasLoadedRef = useRef(false)

  const load = useCallback(async () => {
    if (demo) {
      setWorkspaces(getDemoWorkspaces())
      setError(null)
      hasLoadedRef.current = true
      setLoading(false)
      return
    }
    if (!user) {
      setLoading(false)
      return
    }
    setError(null)
    if (!hasLoadedRef.current) setLoading(true)

    const { data, error: err } = await supabase
      .from('finance_workspaces')
      .select('*')
      .order('created_at', { ascending: true })

    if (err) {
      setError(err.message)
      setLoading(false)
      return
    }

    let rows = (data ?? []) as Workspace[]
    if (!rows.some((w) => w.kind === 'personal')) {
      const { error: rpcErr } = await supabase.rpc('finance_personal_workspace', {
        uid: user.id,
      })
      if (!rpcErr) {
        const refetch = await supabase
          .from('finance_workspaces')
          .select('*')
          .order('created_at', { ascending: true })
        if (!refetch.error && refetch.data) {
          rows = refetch.data as Workspace[]
        }
      }
    }

    setWorkspaces(rows)
    hasLoadedRef.current = true
    setLoading(false)
  }, [user, demo])

  useEffect(() => {
    void load()
    if (demo) {
      return subscribeDemo(() => setWorkspaces(getDemoWorkspaces()))
    }
  }, [load, demo])

  const personalWorkspace = useMemo(
    () => workspaces.find((w) => w.kind === 'personal') ?? null,
    [workspaces],
  )
  const businessWorkspace = useMemo(
    () =>
      workspaces.find((w) => w.kind === 'business' && !w.archived_at) ?? null,
    [workspaces],
  )
  const archivedBusinessWorkspace = useMemo(
    () =>
      workspaces.find((w) => w.kind === 'business' && Boolean(w.archived_at)) ??
      null,
    [workspaces],
  )

  const activeWorkspace = useMemo(() => {
    const matched = workspaces.find(
      (w) => w.id === activeId && !w.archived_at,
    )
    if (matched) return matched
    return personalWorkspace ?? businessWorkspace ?? null
  }, [workspaces, activeId, personalWorkspace, businessWorkspace])

  const switchBook = useCallback(
    (kind: WorkspaceKind): boolean => {
      const target =
        kind === 'personal' ? personalWorkspace : businessWorkspace
      if (!target) return false
      setActiveId(target.id)
      saveWorkspaceId(target.id)
      return true
    },
    [personalWorkspace, businessWorkspace],
  )

  const activateBusiness = useCallback(
    async (input: {
      name: string
      business_type?: string | null
    }): Promise<{ workspace: Workspace | null; error: string | null }> => {
      if (demo) {
        const ws = demoActivateBusiness(input)
        setActiveId(ws.id)
        saveWorkspaceId(ws.id)
        return { workspace: ws, error: null }
      }
      if (!user) return { workspace: null, error: 'Belum login' }

      if (archivedBusinessWorkspace) {
        const { data, error: err } = await supabase
          .from('finance_workspaces')
          .update({
            name: input.name.trim() || archivedBusinessWorkspace.name,
            business_type:
              input.business_type ?? archivedBusinessWorkspace.business_type,
            archived_at: null,
            updated_at: new Date().toISOString(),
          })
          .eq('id', archivedBusinessWorkspace.id)
          .select('*')
          .single()
        if (err) return { workspace: null, error: err.message }
        await load()
        const ws = data as Workspace
        setActiveId(ws.id)
        saveWorkspaceId(ws.id)
        return { workspace: ws, error: null }
      }

      const { data, error: err } = await supabase
        .from('finance_workspaces')
        .insert({
          owner_id: user.id,
          kind: 'business',
          name: input.name.trim(),
          business_type: input.business_type ?? null,
          legal_name: input.name.trim(),
        })
        .select('*')
        .single()
      if (err) return { workspace: null, error: err.message }
      await load()
      const ws = data as Workspace
      setActiveId(ws.id)
      saveWorkspaceId(ws.id)
      return { workspace: ws, error: null }
    },
    [demo, user, archivedBusinessWorkspace, load],
  )

  const updateWorkspace = useCallback(
    async (id: string, patch: WorkspaceUpdateInput): Promise<string | null> => {
      let cleanPatch = patch
      let validatedFormat: string | null = null
      if (patch.po_number_format !== undefined) {
        const check = validatePoNumberFormat(patch.po_number_format ?? '')
        if (!check.valid) return check.error ?? 'Format nomor PO tidak valid.'
        validatedFormat = check.value
        cleanPatch = { ...patch, po_number_format: check.value }
      }
      if (demo) {
        try {
          demoUpdateWorkspace(id, cleanPatch)
          return null
        } catch (e) {
          return e instanceof Error ? e.message : 'Gagal menyimpan profil usaha'
        }
      }
      const { error: err } = await supabase
        .from('finance_workspaces')
        .update({ ...cleanPatch, updated_at: new Date().toISOString() })
        .eq('id', id)
      if (err) {
        const missingCol =
          cleanPatch.po_number_format !== undefined &&
          (err.code === '42703' ||
            err.code === 'PGRST204' ||
            /po_number_format/i.test(err.message ?? ''))
        if (missingCol) {
          const { po_number_format: _ignored, ...restPatch } = cleanPatch
          const { error: retryErr } = await supabase
            .from('finance_workspaces')
            .update({ ...restPatch, updated_at: new Date().toISOString() })
            .eq('id', id)
          if (retryErr) return retryErr.message
          await load()
          if (validatedFormat && validatedFormat !== DEFAULT_PO_NUMBER_FORMAT) {
            return 'Profil tersimpan, namun format nomor PO membutuhkan Migrasi 04.'
          }
          return null
        }
        return err.message
      }
      await load()
      return null
    },
    [demo, load],
  )

  const archiveBusiness = useCallback(
    async (id: string): Promise<string | null> => {
      if (demo) {
        demoArchiveWorkspace(id)
        if (personalWorkspace) {
          setActiveId(personalWorkspace.id)
          saveWorkspaceId(personalWorkspace.id)
        }
        return null
      }
      const { error: err } = await supabase
        .from('finance_workspaces')
        .update({
          archived_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        })
        .eq('id', id)
      if (err) return err.message
      await load()
      if (personalWorkspace) {
        setActiveId(personalWorkspace.id)
        saveWorkspaceId(personalWorkspace.id)
      }
      return null
    },
    [demo, load, personalWorkspace],
  )

  return {
    workspaces,
    personalWorkspace,
    businessWorkspace,
    archivedBusinessWorkspace,
    activeWorkspace,
    isBusiness: activeWorkspace?.kind === 'business',
    loading,
    error,
    reload: load,
    switchBook,
    activateBusiness,
    updateWorkspace,
    archiveBusiness,
  }
}
