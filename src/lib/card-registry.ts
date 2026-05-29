import type { SensorPresence } from '@/lib/supabase'

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Describes a renderable card type.
 * perSensor=true  → one instance per detected sensor (EC, WL, Ambient, Rain)
 * perSensor=false → always exactly one instance (Relay Control, Alarms)
 */
export interface CardDefinition {
  /** Short stable key: 'ec' | 'wl' | 'ambient' | 'rain' | 'relay' | 'alarms' */
  id: string
  /** Human-readable type label shown as card title, e.g. 'Water Level' */
  title: string
  /** True = one card per detected sensor; false = always one card */
  perSensor: boolean
}

/**
 * A resolved, renderable card — one per card visible on the dashboard.
 */
export interface CardInstance {
  /**
   * Unique stable key used in layout config.
   * Per-sensor cards: matches sensorId (e.g. 'wl_13').
   * Fixed cards: matches definition id (e.g. 'relay', 'alarms').
   */
  instanceId: string
  /** Matches CardDefinition.id */
  definitionId: string
  /** Only set for perSensor=true cards. Used to filter chart/metrics queries. */
  sensorId?: string
  /** Type label, e.g. 'Water Level' */
  title: string
  /**
   * Human-readable sensor name from sensor_management.sensor_name.
   * Only set for perSensor=true cards. Shown as subtitle when provided.
   */
  sensorName?: string
}

// ─── Registry ─────────────────────────────────────────────────────────────────

/**
 * All renderable card types in default display order.
 * Components are NOT referenced here — Dashboard.tsx maps definitionId → component
 * to avoid circular imports.
 */
export const CARD_REGISTRY: CardDefinition[] = [
  { id: 'ec',      title: 'EC Level',       perSensor: true  },
  { id: 'wl',      title: 'Water Level',    perSensor: true  },
  { id: 'ambient', title: 'Ambient',        perSensor: true  },
  { id: 'rain',    title: 'Rain',           perSensor: true  },
  { id: 'relay',   title: 'Manual Control', perSensor: false },
  { id: 'alarms',  title: 'Alarms',         perSensor: false },
]

// ─── Builder ──────────────────────────────────────────────────────────────────

/**
 * Expands sensor presence into a flat ordered list of CardInstances.
 * Default order: EC → WL → Ambient → Rain → Relay → Alarms.
 * Within each sensor type, sensors are sorted by their id string.
 */
export function buildCardInstances(presence: SensorPresence): CardInstance[] {
  const instances: CardInstance[] = []

  // Per-sensor cards — one instance per detected sensor
  for (const { id: sensorId, name: sensorName } of [...presence.ec].sort((a, b) => a.id.localeCompare(b.id))) {
    instances.push({ instanceId: sensorId, definitionId: 'ec', sensorId, title: 'EC Level', sensorName })
  }
  for (const { id: sensorId, name: sensorName } of [...presence.wl].sort((a, b) => a.id.localeCompare(b.id))) {
    instances.push({ instanceId: sensorId, definitionId: 'wl', sensorId, title: 'Water Level', sensorName })
  }
  for (const { id: sensorId, name: sensorName } of [...presence.ambient].sort((a, b) => a.id.localeCompare(b.id))) {
    instances.push({ instanceId: sensorId, definitionId: 'ambient', sensorId, title: 'Ambient', sensorName })
  }
  for (const { id: sensorId, name: sensorName } of [...presence.rain].sort((a, b) => a.id.localeCompare(b.id))) {
    instances.push({ instanceId: sensorId, definitionId: 'rain', sensorId, title: 'Rain', sensorName })
  }

  // Fixed cards — always one
  instances.push({ instanceId: 'relay',  definitionId: 'relay',  title: 'Manual Control' })
  instances.push({ instanceId: 'alarms', definitionId: 'alarms', title: 'Alarms'         })

  return instances
}
