// Drops the trailing "(min …)" / "(max …)" threshold hint from an alarm message.
export function displayMessage(message: string): string {
  return message.replace(/\s*\((?:min|max)[^)]*\)$/i, '');
}

// Live alarms that need a physical check, not just acknowledgement. Their button reads "Check"
// and the hint is shown under the message. auto_dosing_alarm (Reset) and maintenance (Open) are not listed.
const CHECK_HINTS: Record<string, string> = {
  device_offline: 'Check the device power and its WiFi or cellular signal.',
  ec_sensor_missing: 'Check the EC probe and its wiring, then ask an admin to rescan.',
  wl_sensor_missing: 'Check the water level sensor and its wiring, then ask an admin to rescan.',
  ec_low: 'Check the nutrient tank and dosing pump. Add nutrients if needed.',
  ec_high: 'Check for over-dosing. Dilute with fresh water if needed.',
  wl_low: 'Check the tank and top it up with water.',
  wl_high: 'Check the tank inlet and stop any refill.',
};

export function checkHint(alarmId: string): string | undefined {
  return CHECK_HINTS[alarmId];
}

export function fmtTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = String(h % 12 || 12).padStart(2, '0');
  const hm = `${h12}:${mm}${ampm}`;
  if (d.toDateString() === now.toDateString()) return hm;
  const day = String(d.getDate()).padStart(2, '0');
  const mon = d.toLocaleString('default', { month: 'short' });
  return `${day} ${mon} ${hm}`;
}
