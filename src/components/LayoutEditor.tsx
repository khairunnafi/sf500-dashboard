import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { GripVertical, X, Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { CardInstance } from '@/lib/card-registry'

// ─── Sortable row (visible card) ──────────────────────────────────────────────

interface SortableRowProps {
  card: CardInstance
  onHide: () => void
}

function SortableRow({ card, onHide }: SortableRowProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } =
    useSortable({ id: card.instanceId })

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    opacity: isDragging ? 0.5 : 1,
  }

  return (
    <div
      ref={setNodeRef}
      style={style}
      className="flex items-center border border-blue-200 rounded-xl bg-white shadow-sm mb-2 overflow-hidden"
    >
      <button
        {...attributes}
        {...listeners}
        className="px-3 h-12 text-slate-300 hover:text-slate-500 cursor-grab active:cursor-grabbing flex-shrink-0 border-r border-slate-100 flex items-center"
        aria-label="Drag to reorder"
      >
        <GripVertical className="h-4 w-4" />
      </button>

      <div className="flex-1 px-3 py-2 min-w-0">
        <p className="text-sm font-semibold text-slate-800 truncate">{card.title}</p>
        {card.sensorName && (
          <p className="text-xs text-slate-400 truncate">{card.sensorName}</p>
        )}
        {!card.sensorName && card.sensorId && (
          <p className="text-xs text-slate-400">{card.sensorId}</p>
        )}
      </div>

      <button
        onClick={onHide}
        className="px-3 h-12 text-slate-300 hover:text-red-500 flex-shrink-0 transition-colors flex items-center"
        aria-label="Hide card"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  )
}

// ─── Hidden row ───────────────────────────────────────────────────────────────

interface HiddenRowProps {
  card: CardInstance
  onRestore: () => void
}

function HiddenRow({ card, onRestore }: HiddenRowProps) {
  return (
    <div className="flex items-center border border-dashed border-slate-300 rounded-xl bg-slate-50 mb-2 overflow-hidden opacity-60">
      <div className="px-3 h-12 text-slate-200 flex-shrink-0 border-r border-slate-200 flex items-center">
        <GripVertical className="h-4 w-4" />
      </div>

      <div className="flex-1 px-3 py-2 min-w-0">
        <p className="text-sm font-semibold text-slate-500 truncate line-through">{card.title}</p>
        {card.sensorName && (
          <p className="text-xs text-slate-400 truncate">{card.sensorName}</p>
        )}
      </div>

      <button
        onClick={onRestore}
        className="px-3 h-12 text-emerald-500 hover:text-emerald-700 flex-shrink-0 transition-colors flex items-center"
        aria-label="Restore card"
      >
        <Plus className="h-4 w-4" />
      </button>
    </div>
  )
}

// ─── LayoutEditor ─────────────────────────────────────────────────────────────

interface LayoutEditorProps {
  visibleCards: CardInstance[]
  hiddenCards: CardInstance[]
  /** Called with instanceIds (not array indices) — useLayoutConfig resolves positions internally */
  onMove: (fromId: string, toId: string) => void
  onToggle: (instanceId: string) => void
  onSave: () => Promise<void>
  onCancel: () => void
  isSaving: boolean
}

export function LayoutEditor({
  visibleCards,
  hiddenCards,
  onMove,
  onToggle,
  onSave,
  onCancel,
  isSaving,
}: LayoutEditorProps) {
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  )

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event
    if (!over || active.id === over.id) return
    // Pass instanceIds — moveCard in useLayoutConfig uses findIndex on the full
    // draftLayout (which includes hidden cards), so IDs are the safe address.
    onMove(String(active.id), String(over.id))
  }

  return (
    <div className="max-w-lg mx-auto">
      {/* Instruction hint */}
      <div className="text-xs text-blue-600 font-semibold bg-blue-50 border border-blue-200 rounded-lg px-3 py-2 mb-4 flex items-center gap-2">
        <GripVertical className="h-3.5 w-3.5 flex-shrink-0" />
        Drag to reorder · × to hide · + to restore
      </div>

      {/* Sortable visible cards */}
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={visibleCards.map(c => c.instanceId)}
          strategy={verticalListSortingStrategy}
        >
          {visibleCards.map(card => (
            <SortableRow
              key={card.instanceId}
              card={card}
              onHide={() => onToggle(card.instanceId)}
            />
          ))}
        </SortableContext>
      </DndContext>

      {visibleCards.length === 0 && (
        <p className="text-sm text-slate-400 text-center py-6">
          All cards are hidden. Restore some below.
        </p>
      )}

      {/* Hidden cards */}
      {hiddenCards.length > 0 && (
        <>
          <p className="text-xs font-bold text-slate-400 uppercase tracking-widest mt-5 mb-2 px-1">
            Hidden
          </p>
          {hiddenCards.map(card => (
            <HiddenRow
              key={card.instanceId}
              card={card}
              onRestore={() => onToggle(card.instanceId)}
            />
          ))}
        </>
      )}

      {/* Action buttons */}
      <div className="flex gap-3 pt-5">
        <Button
          variant="outline"
          onClick={onCancel}
          className="flex-1 border-slate-300"
          disabled={isSaving}
        >
          Cancel
        </Button>
        <Button
          onClick={onSave}
          disabled={isSaving}
          className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
        >
          {isSaving ? 'Saving…' : 'Done'}
        </Button>
      </div>
    </div>
  )
}
