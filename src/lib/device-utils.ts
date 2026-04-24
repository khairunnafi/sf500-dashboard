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
