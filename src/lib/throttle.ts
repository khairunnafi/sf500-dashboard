// In-memory throttle — prevents the same keyed action from firing more than
// once within a given window. Resets automatically when the window expires.
// Not persisted across page reloads; intended for transient UI/logging guards.

const lastCall: Record<string, number> = {}

/**
 * Returns true if the action should proceed, false if it's within the cooldown.
 * @param key   Unique identifier for the action (e.g. `log_sf500_a1b2c3_relay`)
 * @param ms    Minimum milliseconds between allowed calls
 */
export function throttleMs(key: string, ms: number): boolean {
  const now = Date.now()
  if (now - (lastCall[key] ?? 0) < ms) return false
  lastCall[key] = now
  return true
}
