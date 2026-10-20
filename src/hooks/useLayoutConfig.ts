import { useState, useEffect, useCallback } from 'react'
import { getDashboardLayout, saveDashboardLayout, type LayoutEntry, type SensorPresence } from '@/lib/supabase'
import { buildCardInstances, type CardInstance } from '@/lib/card-registry'

// ─── Types ────────────────────────────────────────────────────────────────────

export interface UseLayoutConfigReturn {
  /** Visible cards in display order — drives the dashboard render loop */
  visibleCards: CardInstance[]
  /** Hidden cards in draft order — shown in LayoutEditor for restore */
  hiddenCards: CardInstance[]
  isEditMode: boolean
  enterEditMode: () => void
  cancelEdit: () => void
  /** Move card by instanceId — safer than index-based since hidden cards remain in draftLayout */
  moveCard: (fromId: string, toId: string) => void
  /** Toggle a card's visibility in the draft */
  toggleVisibility: (instanceId: string) => void
  /** Grid columns from the lg breakpoint up (always 1 below it) — active value: draft while editing, else saved */
  columns: 2 | 3
  /** Set the draft column count — only meaningful in edit mode */
  setColumns: (n: 2 | 3) => void
  /** Persist draft to Supabase and exit edit mode. Returns false (and stays in edit mode) on failure. */
  saveLayout: () => Promise<boolean>
  isSaving: boolean
  /** True only if the saved layout explicitly shows this card. Known before sensor presence loads, so the loading skeleton can use it. */
  isSavedVisible: (instanceId: string) => boolean
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Merges saved layout config with the live card instance list.
 * - Saved entries that still exist in `instances` keep their order + visibility.
 * - New instances not in the saved layout are appended at the end, visible.
 * - Saved entries with no matching instance are dropped silently.
 */
function applyLayoutConfig(instances: CardInstance[], saved: LayoutEntry[]): LayoutEntry[] {
  const instanceIds = new Set(instances.map(i => i.instanceId))
  const savedIds    = new Set(saved.map(e => e.id))

  // Start from saved order, drop any that no longer exist
  const merged: LayoutEntry[] = saved.filter(e => instanceIds.has(e.id))

  // Append new instances not yet in saved config
  for (const inst of instances) {
    if (!savedIds.has(inst.instanceId)) {
      merged.push({ id: inst.instanceId, visible: inst.defaultVisible ?? true })
    }
  }

  return merged
}

// ─── Hook ─────────────────────────────────────────────────────────────────────

export function useLayoutConfig(
  deviceName: string | null,
  presence: SensorPresence | null
): UseLayoutConfigReturn {
  const [savedLayout, setSavedLayout]   = useState<LayoutEntry[] | null>(null)
  const [draftLayout, setDraftLayout]   = useState<LayoutEntry[] | null>(null)
  const [savedColumns, setSavedColumns] = useState<2 | 3>(2)
  const [draftColumns, setDraftColumns] = useState<2 | 3 | null>(null)
  const [isEditMode, setIsEditMode]     = useState(false)
  const [isSaving, setIsSaving]         = useState(false)

  // Build canonical instance list from sensor presence
  const instances: CardInstance[] = presence ? buildCardInstances(presence) : []

  // Load saved layout from Supabase when device changes
  useEffect(() => {
    if (!deviceName) { setSavedLayout(null); setSavedColumns(2); return }
    getDashboardLayout(deviceName).then(config => {
      setSavedLayout(config?.entries ?? null)
      setSavedColumns(config?.columns ?? 2)
    })
  }, [deviceName])

  // Auto-cancel edit mode if device changes
  useEffect(() => {
    if (isEditMode) {
      setDraftLayout(null)
      setDraftColumns(null)
      setIsEditMode(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceName])

  // Derive the merged layout (saved config + live instances)
  const mergedLayout: LayoutEntry[] = savedLayout
    ? applyLayoutConfig(instances, savedLayout)
    : instances.map(i => ({ id: i.instanceId, visible: true }))

  // Active layout: draft in edit mode, otherwise merged
  const activeLayout = isEditMode && draftLayout ? draftLayout : mergedLayout

  // Map instanceId → CardInstance for fast lookup
  const instanceMap = new Map(instances.map(i => [i.instanceId, i]))

  const visibleCards: CardInstance[] = activeLayout
    .filter(e => e.visible)
    .map(e => instanceMap.get(e.id))
    .filter((c): c is CardInstance => c !== undefined)

  const hiddenCards: CardInstance[] = activeLayout
    .filter(e => !e.visible)
    .map(e => instanceMap.get(e.id))
    .filter((c): c is CardInstance => c !== undefined)

  const enterEditMode = useCallback(() => {
    setDraftLayout([...mergedLayout])
    setDraftColumns(savedColumns)
    setIsEditMode(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(mergedLayout), savedColumns])

  const cancelEdit = useCallback(() => {
    setDraftLayout(null)
    setDraftColumns(null)
    setIsEditMode(false)
  }, [])

  const moveCard = useCallback((fromId: string, toId: string) => {
    setDraftLayout(prev => {
      if (!prev) return prev
      const fromIndex = prev.findIndex(e => e.id === fromId)
      const toIndex   = prev.findIndex(e => e.id === toId)
      if (fromIndex === -1 || toIndex === -1) return prev
      const next = [...prev]
      const [moved] = next.splice(fromIndex, 1)
      next.splice(toIndex, 0, moved)
      return next
    })
  }, [])

  const toggleVisibility = useCallback((instanceId: string) => {
    setDraftLayout(prev => {
      if (!prev) return prev
      return prev.map(e => e.id === instanceId ? { ...e, visible: !e.visible } : e)
    })
  }, [])

  const saveLayout = useCallback(async () => {
    if (!deviceName || !draftLayout) return false
    const columnsToSave = draftColumns ?? savedColumns
    setIsSaving(true)
    const res = await saveDashboardLayout(deviceName, { entries: draftLayout, columns: columnsToSave })
    setIsSaving(false)
    if (!res.success) return false   // stay in edit mode — draft is preserved, nothing silently lost
    setSavedLayout(draftLayout)
    setSavedColumns(columnsToSave)
    setDraftLayout(null)
    setDraftColumns(null)
    setIsEditMode(false)
    return true
  }, [deviceName, draftLayout, draftColumns, savedColumns])

  return {
    visibleCards,
    hiddenCards,
    isEditMode,
    enterEditMode,
    cancelEdit,
    moveCard,
    toggleVisibility,
    columns: isEditMode && draftColumns ? draftColumns : savedColumns,
    setColumns: setDraftColumns,
    saveLayout,
    isSaving,
    isSavedVisible: (instanceId: string) => savedLayout?.some(e => e.id === instanceId && e.visible) ?? false,
  }
}
