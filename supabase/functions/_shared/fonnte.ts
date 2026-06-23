const FONNTE_TOKEN = Deno.env.get('FONNTE_TOKEN')!

// Returns local Malaysian number without country code (e.g. "0194711243").
// Fonnte prepends countryCode='60' on its side.
export function normalizePhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, '')
  if (!digits) return null
  if (digits.startsWith('60') && digits.length >= 11) return digits.slice(2)
  if (digits.startsWith('0') && digits.length >= 9) return digits
  if (digits.startsWith('1') && digits.length >= 8) return `0${digits}`
  return null
}

export async function sendFonnte(phone: string, message: string): Promise<boolean> {
  try {
    const res = await fetch('https://api.fonnte.com/send', {
      method: 'POST',
      headers: {
        Authorization: FONNTE_TOKEN,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ target: phone, message, countryCode: '60' }),
    })
    const body = await res.json()
    console.log(`Fonnte → ${phone}:`, body)
    return body.status === true
  } catch (err) {
    console.error('Fonnte send error:', err)
    return false
  }
}
