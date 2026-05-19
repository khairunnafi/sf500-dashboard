// Maps known Supabase / Postgres error codes to safe, user-facing messages.
// Raw error.message must never be shown in toasts — it leaks schema details.

const ERROR_MAP: Record<string, string> = {
  // Postgres
  '23505': 'This entry already exists.',
  '23503': 'This record is linked to other data and cannot be removed.',
  '42501': 'You do not have permission to do that.',
  'PGRST116': 'Record not found.',
  'PGRST301': 'Your session has expired. Please log in again.',

  // Supabase Auth
  'invalid_credentials': 'Incorrect email or password.',
  'email_not_confirmed': 'Please verify your email address before signing in.',
  'user_already_exists': 'An account with this email already exists.',
  'weak_password': 'Password is too weak. Use at least 8 characters.',
  'over_email_send_rate_limit': 'Too many emails sent. Please wait a moment before trying again.',
  'same_password': 'Your new password must be different from your current password.',
  'otp_expired': 'This link has expired. Please request a new one.',
}

export function userFacingError(error: unknown): string {
  if (!error) return 'An unexpected error occurred.'
  const code: string = (error as any)?.code ?? (error as any)?.error_code ?? ''
  const msg: string = (error as any)?.message ?? String(error)
  return ERROR_MAP[code] ?? ERROR_MAP[msg] ?? 'Something went wrong. Please try again.'
}

export function logError(context: string, error: unknown): void {
  console.error(`[${context}]`, error)
}
