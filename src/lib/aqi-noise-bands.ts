// Shared band/color tables for Air Quality and Noise — single source of truth
// for AqiCard.tsx, NoiseCard.tsx, and the Analytics heatmap (AnalyticsCard.tsx),
// so all three always agree on what counts as "Good"/"Low" etc. and which color
// represents it.

export type Pollutant = 'pm25' | 'pm10'

// US EPA AQI breakpoints (2024 revision), 24-hour concentration basis — PM2.5 and
// PM10 use different concentration scales for the same category, so each pollutant
// needs its own breakpoint table; colors follow the standard EPA AQI palette.
export const AQI_BREAKPOINTS: Record<Pollutant, { max: number; label: string; color: string }[]> = {
  pm25: [
    { max: 9.0,   label: 'Good',                            color: '#22c55e' },
    { max: 35.4,  label: 'Moderate',                         color: '#eab308' },
    { max: 55.4,  label: 'Unhealthy for Sensitive Groups',    color: '#f97316' },
    { max: 125.4, label: 'Unhealthy',                         color: '#ef4444' },
    { max: 225.4, label: 'Very Unhealthy',                    color: '#a855f7' },
    { max: Infinity, label: 'Hazardous',                      color: '#7f1d1d' },
  ],
  pm10: [
    { max: 54.0,  label: 'Good',                            color: '#22c55e' },
    { max: 154.0, label: 'Moderate',                         color: '#eab308' },
    { max: 254.0, label: 'Unhealthy for Sensitive Groups',    color: '#f97316' },
    { max: 354.0, label: 'Unhealthy',                         color: '#ef4444' },
    { max: 424.0, label: 'Very Unhealthy',                    color: '#a855f7' },
    { max: Infinity, label: 'Hazardous',                      color: '#7f1d1d' },
  ],
}

// Anchored to real published standards rather than interpolated guesses:
// - WHO: daytime community noise should not exceed 50 dB LAeq (avoids moderate annoyance)
// - NIOSH: Recommended Exposure Limit 85 dB (8h TWA) — hearing-protection threshold
// - OSHA: Permissible Exposure Limit 90 dB TWA — the legal occupational limit
// "Low" intentionally has no fixed color — it renders with the theme's primary
// color, matching the "Normal" badge on EC/WL/Rain cards elsewhere in this app.
export const NOISE_LEVELS: { max: number; label: string; color: string | null }[] = [
  { max: 50,  label: 'Low',      color: null },
  { max: 85,  label: 'Moderate', color: '#eab308' },
  { max: 90,  label: 'Warning',  color: '#f97316' },
  { max: Infinity, label: 'High', color: '#ef4444' },
]

export function noiseLevel(db: number) {
  return NOISE_LEVELS.find(l => db < l.max) ?? NOISE_LEVELS[NOISE_LEVELS.length - 1]
}

export function aqiCategory(pollutant: Pollutant, value: number) {
  const table = AQI_BREAKPOINTS[pollutant]
  return table.find(b => value <= b.max) ?? table[table.length - 1]
}
