import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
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
  /** Grid columns from the lg breakpoint up (always 1 below it, on phone/tablet-portrait) */
  columns: 2 | 3
  onColumnsChange: (n: 2 | 3) => void
  onSave: () => Promise<void>
  onCancel: () => void
  isSaving: boolean
}

export function LayoutEditor({
  visibleCards,
  hiddenCards,
  onMove,
  onToggle,
  columns,
  onColumnsChange,
  onSave,
  onCancel,
  isSaving,
}: LayoutEditorProps) {
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 8 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 5 } }),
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
          <p className="text-xs font-bold text-slate-400 mt-5 mb-2 px-1">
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

      {/* Columns — applies from the laptop / iPad-landscape breakpoint up; phone and
          iPad-portrait always stay single-column regardless of this setting */}
      <div className="flex items-center justify-between border border-slate-200 rounded-xl bg-white p-3 mt-5">
        <span className="text-sm font-semibold text-slate-800">Columns</span>
        <div className="relative grid grid-cols-2 w-20 bg-slate-100 border border-slate-200 rounded-full overflow-hidden">
          <div
            className="absolute inset-y-0.5 left-0 rounded-full bg-emerald-600 shadow-sm"
            style={{
              width: 'calc(100% / 2)',
              transform: `translateX(calc(${columns === 3 ? 1 : 0} * 100%))`,
              transition: 'transform 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275)',
            }}
          />
          {([2, 3] as const).map((n) => (
            <button
              key={n}
              type="button"
              onClick={() => onColumnsChange(n)}
              className={`relative z-10 py-1.5 text-xs text-center transition-colors duration-300 ${
                columns === n ? 'text-white font-bold' : 'text-slate-500 font-medium'
              }`}
            >
              {n}
            </button>
          ))}
        </div>
      </div>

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
