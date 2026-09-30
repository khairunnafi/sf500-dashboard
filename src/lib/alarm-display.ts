// Drops the trailing "(min …)" / "(max …)" threshold hint from an alarm message.
export function displayMessage(message: string): string {
  return message.replace(/\s*\((?:min|max)[^)]*\)$/i, '');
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
