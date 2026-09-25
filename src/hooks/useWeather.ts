import { useState, useEffect } from 'react';

export interface WeatherData {
  weatherCode: number | null;
  temperature: number | null;
  isDay: boolean;
  isLoading: boolean;
}

const CACHE_TTL_MS = 30 * 60 * 1000;
// Daily forecast values only update a handful of times a day upstream — a
// longer TTL than the 30-min current-weather cache avoids re-fetching on
// every dashboard remount without showing stale data.
const FORECAST_CACHE_TTL_MS = 3 * 60 * 60 * 1000;
const GEO_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const WX_URL = 'https://api.open-meteo.com/v1/forecast';
const AQ_URL = 'https://air-quality-api.open-meteo.com/v1/air-quality';

interface Coords { latitude: number; longitude: number }

export interface DailyForecast {
  date: string; // ISO date, e.g. "2026-09-25"
  weatherCode: number;
  tempMax: number;
  tempMin: number;
  precipProbability: number; // %, 0-100
  usAqi: number | null;
}

export interface WeatherForecastData {
  days: DailyForecast[];
  isLoading: boolean;
}

// Keep in sync with DailyForecast's fields — used to detect a cached
// response written under an older shape of this interface (see the shape
// check in useWeatherForecast).
const EXPECTED_DAY_KEYS: (keyof DailyForecast)[] = ['date', 'weatherCode', 'tempMax', 'tempMin', 'precipProbability', 'usAqi'];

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

async function fetchDailyForecast(coords: Coords): Promise<Omit<DailyForecast, 'usAqi'>[] | null> {
  try {
    const res = await fetch(
      `${WX_URL}?latitude=${coords.latitude}&longitude=${coords.longitude}` +
      `&daily=weathercode,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
      `&forecast_days=5&timezone=auto`
    );
    const data = await res.json();
    const d = data.daily;
    if (!d?.time?.length) return null;
    return (d.time as string[]).map((date, i) => ({
      date,
      weatherCode: d.weathercode[i] as number,
      tempMax: Math.round(d.temperature_2m_max[i] as number),
      tempMin: Math.round(d.temperature_2m_min[i] as number),
      precipProbability: Math.round((d.precipitation_probability_max?.[i] as number) ?? 0),
    }));
  } catch {
    return null;
  }
}

// Open-Meteo's Air Quality API has no daily-aggregate AQI parameter (only
// hourly `us_aqi`), so the daily max is computed client-side from the hourly
// series — matches the EPA convention of reporting a day's AQI as its peak.
async function fetchDailyAqiMax(coords: Coords): Promise<Map<string, number>> {
  const byDate = new Map<string, number>();
  try {
    const res = await fetch(
      `${AQ_URL}?latitude=${coords.latitude}&longitude=${coords.longitude}` +
      `&hourly=us_aqi&forecast_days=5&timezone=auto`
    );
    const data = await res.json();
    const times: string[] = data.hourly?.time ?? [];
    const values: number[] = data.hourly?.us_aqi ?? [];
    times.forEach((t, i) => {
      const value = values[i];
      if (value == null) return;
      const date = t.slice(0, 10);
      const existing = byDate.get(date);
      if (existing === undefined || value > existing) byDate.set(date, value);
    });
  } catch {
    /* AQI is a supplementary field — leave the map empty on failure */
  }
  return byDate;
}

export function useWeatherForecast(
  city: string | null,
  state?: string | null,
  country?: string | null
): WeatherForecastData {
  const [data, setData] = useState<WeatherForecastData>({ days: [], isLoading: false });

  useEffect(() => {
    const c = city?.trim() ?? '';
    const s = state?.trim() ?? '';
    const cn = country?.trim() ?? '';
    if (!c && !s && !cn) { setData({ days: [], isLoading: false }); return; }

    const cacheKey = `wxf5b_${c}_${s}_${cn}`;

    try {
      const raw = localStorage.getItem(cacheKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        // Shape check, not just a TTL check — a cache entry written a moment
        // before a field was added to DailyForecast (e.g. during a fast
        // edit-reload cycle) is still "fresh" by timestamp but missing the
        // new field, and every `!= null` guard reading it would silently
        // treat that field as absent forever until the TTL expires. Comparing
        // key sets against a fresh empty day catches that without requiring
        // a manual cache-key version bump on every future field addition.
        const shapeOk = parsed.days.length === 0 || EXPECTED_DAY_KEYS.every((k) => k in parsed.days[0]);
        if (shapeOk && Date.now() - parsed.ts < FORECAST_CACHE_TTL_MS) {
          setData({ days: parsed.days, isLoading: false });
          return;
        }
      }
    } catch (_) { /* cache miss — proceed to network fetch */ }

    let active = true;
    setData({ days: [], isLoading: true });

    (async () => {
      try {
        let coords: Coords | null = null;
        if (c) coords = await geocode(c, cn);
        if (!coords && s) coords = await geocode(s, cn);
        if (!coords && cn) coords = await geocode(cn, '');

        if (!coords || !active) { setData({ days: [], isLoading: false }); return; }

        const [baseDays, aqiByDate] = await Promise.all([
          fetchDailyForecast(coords),
          fetchDailyAqiMax(coords),
        ]);
        if (!baseDays || !active) { setData({ days: [], isLoading: false }); return; }

        const days: DailyForecast[] = baseDays.map((d) => ({ ...d, usAqi: aqiByDate.get(d.date) ?? null }));

        localStorage.setItem(cacheKey, JSON.stringify({ days, ts: Date.now() }));
        if (active) setData({ days, isLoading: false });
      } catch {
        if (active) setData({ days: [], isLoading: false });
      }
    })();

    return () => { active = false; };
  }, [city, state, country]);

  return data;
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
    if (!c && !s && !cn) { setData({ weatherCode: null, temperature: null, isDay: true, isLoading: false }); return; }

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
