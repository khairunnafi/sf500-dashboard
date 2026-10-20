// Farm Log categories and units. The values must match the CHECK constraints on public.farm_log.

export type FarmLogCategory = 'fertiliser' | 'pest_control' | 'harvest' | 'maintenance' | 'misc'
export type FarmLogUnit = 'kg' | 'g' | 'L' | 'ml' | 'pcs' | 'min' | 'h'

export interface FarmLogEntry {
  id: number
  device: string
  logged_at: string
  category: FarmLogCategory
  amount: number | null
  unit: FarmLogUnit | null
  note: string | null
  created_by_name: string | null
  created_at: string
}

// notes: quick-pick texts shown as chips under the Note box (tapping one fills the note)
// color: text colour of the underlined parts of the entry sentence
export const FARM_LOG_CATEGORIES: { id: FarmLogCategory; label: string; units: FarmLogUnit[]; notes: string[]; color: string }[] = [
  { id: 'fertiliser',   label: 'Fertiliser',   units: ['kg', 'g', 'L'],          notes: [],                    color: 'text-emerald-700' },
  { id: 'pest_control', label: 'Pest Control', units: ['ml', 'L', 'g'],          notes: [],                    color: 'text-amber-700' },
  { id: 'harvest',      label: 'Harvest',      units: ['kg', 'pcs'],             notes: [],                    color: 'text-violet-700' },
  { id: 'maintenance',  label: 'Maintenance',  units: ['min', 'h'],              notes: [],                    color: 'text-blue-700' },
  { id: 'misc',         label: 'Misc',         units: ['kg', 'L', 'min', 'pcs'], notes: [],                    color: 'text-slate-600' },
]

export const farmLogCategory = (id: FarmLogCategory) =>
  FARM_LOG_CATEGORIES.find(c => c.id === id) ?? FARM_LOG_CATEGORIES[FARM_LOG_CATEGORIES.length - 1]

// 1000 -> "1,000", 2.5 -> "2.5"
export const formatAmount = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 6 })

// "Today, 11:27 PM" / "Yesterday, 4:05 PM" / "19 Oct, 9:12 AM" (viewer's local time)
export function whenLabel(iso: string): string {
  const d = new Date(iso)
  const now = new Date()
  const yesterday = new Date()
  yesterday.setDate(now.getDate() - 1)
  const day = d.toDateString() === now.toDateString() ? 'Today'
    : d.toDateString() === yesterday.toDateString() ? 'Yesterday'
    : `${d.getDate()} ${d.toLocaleString('en-US', { month: 'short' })}`
  return `${day}, ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
}

// An entry as a sentence. Parts with hl set are underlined and coloured by category.
export type SentencePart = { text: string; hl?: boolean }

export function farmLogSentence(e: Pick<FarmLogEntry, 'category' | 'amount' | 'unit'>): SentencePart[] {
  const t = (text: string): SentencePart => ({ text })
  const h = (text: string): SentencePart => ({ text, hl: true })
  const amt = e.amount !== null ? `${formatAmount(e.amount)} ${e.unit}` : null
  switch (e.category) {
    case 'fertiliser':   return amt ? [t('Added '), h(amt), t(' of '), h('fertiliser')] : [t('Added '), h('fertiliser')]
    case 'pest_control': return amt ? [t('Applied '), h(amt), t(' of '), h('pest control')] : [t('Applied '), h('pest control')]
    case 'harvest':      return amt ? [t('Collected '), h(amt), t(' of '), h('harvest')] : [t('Collected '), h('harvest')]
    case 'maintenance':  return amt ? [t('Ran '), h('maintenance'), t(' for '), h(amt)] : [t('Ran '), h('maintenance')]
    default:             return amt ? [t('Logged '), h(amt), t(' under '), h('Misc')] : [t('Logged under '), h('Misc')]
  }
}

// "Fertiliser, 2.5 kg (Top-up, bed 3)". Used for the activity-log rows, whose prefixes
// ("Farm log added:" / "Farm log deleted:") must not match any activity_log trigger.
export function farmLogSummary(e: Pick<FarmLogEntry, 'category' | 'amount' | 'unit' | 'note'>): string {
  const amount = e.amount !== null ? `, ${formatAmount(e.amount)} ${e.unit}` : ''
  const note = e.note ? ` (${e.note})` : ''
  return `${farmLogCategory(e.category).label}${amount}${note}`
}
