import { useState, useEffect } from 'react';

export interface WeatherData {
  weatherCode: number | null;
  temperature: number | null;
  isDay: boolean;
  isLoading: boolean;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const WX_URL = 'https://api.open-meteo.com/v1/forecast';

interface Coords { latitude: number; longitude: number }

async function geocode(name: string, preferCountry: string): Promise<Coords | null> {
  if (!name.trim()) return null;
  try {
    const res = await fetch(
      `${GEO_URL}?name=${encodeURIComponent(name)}&count=5&language=en&format=json`
    );
    const data = await res.json();
    const results: any[] = data.results ?? [];
    if (!results.length) return null;
    // Prefer a result whose country matches; fall back to first result
    const match = preferCountry
      ? (results.find(r => r.country === preferCountry) ?? results[0])
      : results[0];
    return { latitude: match.latitude, longitude: match.longitude };
  } catch {
    return null;
  }
}

async function fetchCurrentWeather(
  coords: Coords
): Promise<{ weatherCode: number; temperature: number; isDay: boolean } | null> {
  try {
    const res = await fetch(
      `${WX_URL}?latitude=${coords.latitude}&longitude=${coords.longitude}&current_weather=true`
    );
    const data = await res.json();
    const cw = data.current_weather;
    if (!cw) return null;
    return {
      weatherCode: cw.weathercode as number,
      temperature: Math.round(cw.temperature as number),
      isDay: cw.is_day === 1,
    };
  } catch {
    return null;
  }
}

export function useWeather(
  city: string | null,
  state?: string | null,
  country?: string | null
): WeatherData {
  const [data, setData] = useState<WeatherData>({ weatherCode: null, temperature: null, isDay: true, isLoading: false });

  useEffect(() => {
    const c = city?.trim() ?? '';
    const s = state?.trim() ?? '';
    const cn = country?.trim() ?? '';
    if (!c && !s && !cn) return;

    const cacheKey = `wx_${c}_${s}_${cn}`;

    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Date.now() - parsed.ts < CACHE_TTL_MS) {
          setData({ weatherCode: parsed.weatherCode, temperature: parsed.temperature, isDay: parsed.isDay ?? true, isLoading: false });
          return;
        }
      }
    } catch (_) { /* cache miss — proceed to network fetch */ }

    let active = true;
    setData({ weatherCode: null, temperature: null, isDay: true, isLoading: true });

    (async () => {
      try {
        // Fallback chain: city → state → country
        let coords: Coords | null = null;
        if (c) coords = await geocode(c, cn);
        if (!coords && s) coords = await geocode(s, cn);
        if (!coords && cn) coords = await geocode(cn, '');

        if (!coords || !active) { setData({ weatherCode: null, temperature: null, isDay: true, isLoading: false }); return; }

        const wx = await fetchCurrentWeather(coords);
        if (!wx || !active) { setData({ weatherCode: null, temperature: null, isDay: true, isLoading: false }); return; }

        localStorage.setItem(cacheKey, JSON.stringify({ ...wx, ts: Date.now() }));
        if (active) setData({ weatherCode: wx.weatherCode, temperature: wx.temperature, isDay: wx.isDay, isLoading: false });
      } catch {
        if (active) setData({ weatherCode: null, temperature: null, isDay: true, isLoading: false });
      }
    })();

    return () => { active = false; };
  }, [city, state, country]);

  return data;
}
