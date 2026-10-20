// Shared overdue/expiry predicates for calibration schedules and device warranty.
// Used by the Maintenance page (per-row display) and the DashboardHeader badge
// count (supabase.ts) so both stay in sync if the cutoff logic ever changes.

// Local calendar date as 'YYYY-MM-DD', comparable lexicographically with the
// 'YYYY-MM-DD' date strings Postgres returns for next_due_date. Used both for
// the in-JS overdue check and as the cutoff for a server-side count query.
export function todayDateStr(): string {
  const d = new Date()
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

export function isCalibrationOverdue(nextDueDate: string): boolean {
  return nextDueDate < todayDateStr()
}

export function isWarrantyExpired(endDate: string): boolean {
  return new Date(endDate + 'T23:59:59').getTime() <= Date.now()
}

export function daysUntil(dateStr: string): number {
  return Math.round((Date.parse(dateStr + 'T00:00:00') - Date.parse(todayDateStr() + 'T00:00:00')) / 86_400_000)
}
