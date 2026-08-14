/**
 * Extracts the 6-character alphanumeric suffix from a device name.
 * Used to derive MQTT topics and storage keys.
 */
export function deriveDeviceSuffix(deviceName: string | null): string | null {
  if (!deviceName) return null;
  const suffix = deviceName.replace(/[^a-zA-Z0-9]/g, '').slice(-6).toLowerCase();
  if (!suffix || suffix.length !== 6) return null;
  return suffix;
}

// Firmware version that introduces the reset_auto_dosing MQTT command
// (see docs/superpowers/specs/2026-08-14-auto-dosing-alarm-instant-reset-design.md).
// Devices below this version fall back to the off-then-manual-reenable reset.
const MIN_FW_INSTANT_AUTO_DOSING_RESET = '1.2.1';

/**
 * True if the device's reported firmware version is new enough to handle
 * the reset_auto_dosing MQTT command. `fw` is the live-reported version
 * string (e.g. "1.2.1") from the MQTT data payload's `fw` field, or null
 * if no data has been received yet this session — treated as unsupported.
 */
export function supportsInstantAutoDosingReset(fw: string | null): boolean {
  if (!fw) return false;
  const a = fw.split('.').map(Number);
  const b = MIN_FW_INSTANT_AUTO_DOSING_RESET.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  }
  return true; // equal
}
