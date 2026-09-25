import { CalendarDays, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useEffect, useState } from 'react';
import { getUserLocation } from '@/lib/supabase';
import { useWeatherForecast } from '@/hooks/useWeather';
import WeatherAnimation from '@/components/WeatherAnimation';

const DOW_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// WMO weather-code -> short human label (open-meteo's `weathercode`, same
// codes WeatherAnimation.codeToScene groups into icon scenes).
const WEATHER_CODE_LABELS: Record<number, string> = {
  0: 'Sunny', 1: 'Mainly Clear', 2: 'Partly Cloudy', 3: 'Overcast',
  45: 'Foggy', 48: 'Foggy',
  51: 'Light Drizzle', 53: 'Drizzle', 55: 'Dense Drizzle',
  56: 'Freezing Drizzle', 57: 'Freezing Drizzle',
  61: 'Light Rain', 63: 'Rain', 65: 'Heavy Rain',
  66: 'Freezing Rain', 67: 'Freezing Rain',
  71: 'Light Snow', 73: 'Snow', 75: 'Heavy Snow', 77: 'Snow Grains',
  80: 'Rain Showers', 81: 'Rain Showers', 82: 'Heavy Rain Showers',
  85: 'Snow Showers', 86: 'Heavy Snow Showers',
  95: 'Thunderstorm', 96: 'Thunderstorm', 99: 'Severe Thunderstorm',
};

function weatherCodeLabel(code: number): string {
  return WEATHER_CODE_LABELS[code] ?? 'Cloudy';
}

// US EPA AQI categories (0-500 index), same palette AqiCard uses for its
// PM2.5/PM10 breakpoints — this is the final computed index, not a
// concentration, so it gets its own table rather than reusing that one.
const US_AQI_LEVELS: { max: number; bg: string; text: string }[] = [
  { max: 50,  bg: '#22c55e', text: '#052e16' },
  { max: 100, bg: '#eab308', text: '#422006' },
  { max: 150, bg: '#f97316', text: '#431407' },
  { max: 200, bg: '#ef4444', text: '#ffffff' },
  { max: 300, bg: '#a855f7', text: '#ffffff' },
  { max: Infinity, bg: '#7f1d1d', text: '#ffffff' },
];

function usAqiStyle(value: number): { bg: string; text: string } {
  const level = US_AQI_LEVELS.find(l => value <= l.max) ?? US_AQI_LEVELS[US_AQI_LEVELS.length - 1];
  return level;
}

interface ForecastCardProps {
  deviceName?: string | null;
}

// Open-Meteo returns "YYYY-MM-DD" in the location's local calendar day
// (timezone=auto) — parse as local, not UTC, or the day-of-week can shift.
function dayLabel(dateStr: string, index: number): string {
  if (index === 0) return 'Today';
  const d = new Date(`${dateStr}T00:00:00`);
  return DOW_LABELS[d.getDay()];
}

const ForecastCard = ({ deviceName }: ForecastCardProps) => {
  const [location, setLocation] = useState<{ city: string; state: string; country: string } | null>(null);
  const [locationLoaded, setLocationLoaded] = useState(false);

  useEffect(() => {
    let active = true;
    setLocationLoaded(false);
    getUserLocation(deviceName || undefined).then((result) => {
      if (!active) return;
      if (result.success && (result.city || result.state || result.country)) {
        setLocation({ city: result.city || '', state: result.state || '', country: result.country || '' });
      } else {
        setLocation(null);
      }
      setLocationLoaded(true);
    });
    return () => { active = false; };
  }, [deviceName]);

  const { days, isLoading } = useWeatherForecast(
    location?.city || null,
    location?.state || null,
    location?.country || null
  );

  const fetching = !locationLoaded || isLoading;

  return (
    <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group h-full flex flex-col">
      <div className="absolute inset-0 bg-muted/20" />

      <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
              <CalendarDays className="h-6 w-6 text-primary" />
            </div>
            <div>
              <span className="text-xl font-bold text-foreground tracking-tight">5-Day Forecast</span>
              {location && (location.city || location.state) && (
                <p className="text-xs text-muted-foreground mt-0.5 font-normal">
                  {[location.city, location.state].filter(Boolean).join(', ')}
                </p>
              )}
            </div>
          </CardTitle>
          {fetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
        </div>
      </CardHeader>

      <CardContent className="relative z-10 flex-1">
        {locationLoaded && !location ? (
          <div className="flex items-center justify-center h-48 text-sm text-muted-foreground text-center px-4">
            Set a location for this device to see the forecast.
          </div>
        ) : days.length === 0 ? (
          <div className="flex items-center justify-center h-48">
            {fetching
              ? <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              : <span className="text-sm text-muted-foreground">Forecast unavailable</span>}
          </div>
        ) : (
          <div className="grid grid-cols-5 gap-2 mt-4 h-72">
            {days.map((d, i) => (
              <div key={d.date} className="flex flex-col items-center justify-between h-full py-4 rounded-[28px] bg-muted/40 border border-border">
                <div className="flex flex-col items-center">
                  <span className="text-lg font-bold text-foreground">{d.tempMax}°C</span>
                  <span className="text-sm text-muted-foreground">{d.tempMin}°C</span>
                </div>
                <WeatherAnimation weatherCode={d.weatherCode} isDay width={64} height={42} />
                <div className="flex flex-col items-center -mt-1">
                  <span className="text-[10px] leading-tight text-center text-muted-foreground w-16">{weatherCodeLabel(d.weatherCode)}</span>
                  <span className="text-sm font-semibold text-blue-500 mt-0.5">{d.precipProbability}%</span>
                </div>
                {d.usAqi != null && (
                  <div className="flex flex-col items-center gap-0.5">
                    <span className="text-[10px] text-muted-foreground">AQI</span>
                    <span
                      className="px-3 py-0.5 rounded-full text-sm font-normal"
                      style={{ backgroundColor: usAqiStyle(d.usAqi).bg, color: usAqiStyle(d.usAqi).text }}
                    >
                      {d.usAqi}
                    </span>
                  </div>
                )}
                <span className="text-sm font-semibold text-foreground">{dayLabel(d.date, i)}</span>
              </div>
            ))}
          </div>
        )}
        {days.length > 0 && (
          <p className="absolute bottom-2 right-4 text-[10px] text-muted-foreground/60">Source: Open-Meteo</p>
        )}
      </CardContent>
    </Card>
  );
};

export default ForecastCard;
