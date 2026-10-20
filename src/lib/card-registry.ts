import type { SensorPresence } from '@/lib/supabase'

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * Describes a renderable card type.
 * perSensor=true  → one instance per detected sensor (EC, WL, Ambient, Rain)
 * perSensor=false → always exactly one instance (Relay Control, Alarms)
 */
export interface CardDefinition {
  /** Short stable key: 'ec' | 'wl' | 'ambient' | 'rain' | 'relay' | 'alarms' | 'analytics' */
  id: string
  /** Human-readable type label shown as card title, e.g. 'Water Level' */
  title: string
  /** True = one card per detected sensor; false = always one card */
  perSensor: boolean
  /** When true (default), card starts visible on first load. Set false to start hidden. */
  defaultVisible?: boolean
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
  /** Mirrors CardDefinition.defaultVisible — carried here so applyLayoutConfig can read it without the registry. */
  defaultVisible?: boolean
}

// ─── Registry ─────────────────────────────────────────────────────────────────

/**
 * All renderable card types in default display order.
 * Components are NOT referenced here — Dashboard.tsx maps definitionId → component
 * to avoid circular imports.
 */
export const CARD_REGISTRY: CardDefinition[] = [
  { id: 'ec',        title: 'EC Level',       perSensor: true  },
  { id: 'wl',        title: 'Water Level',    perSensor: true  },
  { id: 'ambient',   title: 'Ambient',        perSensor: true  },
  { id: 'rain',      title: 'Rain',           perSensor: true  },
  { id: 'aqi',       title: 'Air Quality',    perSensor: true  },
  { id: 'noise',     title: 'Noise Level',    perSensor: true  },
  { id: 'windrose',  title: 'Wind',           perSensor: true  },
  { id: 'relay',     title: 'Manual Control', perSensor: false },
  { id: 'alarms',    title: 'Alarms',         perSensor: false },
  { id: 'analytics', title: 'Analytics',      perSensor: false, defaultVisible: false },
  { id: 'forecast',  title: '5-Day Forecast', perSensor: false, defaultVisible: false },
  { id: 'farmlog',   title: 'Farm Log',       perSensor: false, defaultVisible: false },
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
  // sensorName is only set when a real name exists; empty string → undefined so subtitle never renders
  const name = (n: string) => n || undefined

  for (const { id: sensorId, name: n } of [...presence.ec].sort((a, b) => a.id.localeCompare(b.id))) {
    instances.push({ instanceId: sensorId, definitionId: 'ec', sensorId, title: 'EC Level', sensorName: name(n) })
  }
  for (const { id: sensorId, name: n } of [...presence.wl].sort((a, b) => a.id.localeCompare(b.id))) {
    instances.push({ instanceId: sensorId, definitionId: 'wl', sensorId, title: 'Water Level', sensorName: name(n) })
  }
  for (const { id: sensorId, name: n } of [...presence.ambient].sort((a, b) => a.id.localeCompare(b.id))) {
    instances.push({ instanceId: sensorId, definitionId: 'ambient', sensorId, title: 'Ambient', sensorName: name(n) })
  }
  for (const { id: sensorId, name: n } of [...presence.rain].sort((a, b) => a.id.localeCompare(b.id))) {
    instances.push({ instanceId: sensorId, definitionId: 'rain', sensorId, title: 'Rain', sensorName: name(n) })
  }

  // One weather-station presence entry fans out to four card instances
  // (unlike every other perSensor type, which is a 1:1 entry-to-card mapping).
  // The old Ambient sensor takes priority for the shared temp/humid/lux Ambient
  // card (matches firmware's readSensors() precedence) — if a device somehow
  // reports both, skip the weather station's duplicate 'ambient' instance
  // rather than rendering two Ambient cards for one device. weatherAmbientAdded
  // also caps it at one Ambient card when a device has multiple weather-station
  // sensors (the admin panel's manual add allows IDs 33-35) and none is real
  // Ambient — only the first sorted weather sensor gets the Ambient instance.
  let weatherAmbientAdded = false
  for (const { id: sensorId, name: n } of [...presence.weather].sort((a, b) => a.id.localeCompare(b.id))) {
    if (presence.ambient.length === 0 && !weatherAmbientAdded) {
      instances.push({ instanceId: `${sensorId}_ambient`, definitionId: 'ambient', sensorId, title: 'Ambient', sensorName: name(n) })
      weatherAmbientAdded = true
    }
    instances.push({ instanceId: `${sensorId}_aqi`,      definitionId: 'aqi',      sensorId, title: 'Air Quality',  sensorName: name(n) })
    instances.push({ instanceId: `${sensorId}_noise`,    definitionId: 'noise',    sensorId, title: 'Noise Level',  sensorName: name(n) })
    instances.push({ instanceId: `${sensorId}_windrose`, definitionId: 'windrose', sensorId, title: 'Wind',         sensorName: name(n) })
  }

  // Fixed cards — always one
  instances.push({ instanceId: 'relay',     definitionId: 'relay',     title: 'Manual Control' })
  instances.push({ instanceId: 'alarms',    definitionId: 'alarms',    title: 'Alarms'         })
  instances.push({ instanceId: 'analytics', definitionId: 'analytics', title: 'Analytics', defaultVisible: false })
  instances.push({ instanceId: 'forecast',  definitionId: 'forecast',  title: '5-Day Forecast', defaultVisible: false })
  instances.push({ instanceId: 'farmlog',   definitionId: 'farmlog',   title: 'Farm Log', defaultVisible: false })

  return instances
}
