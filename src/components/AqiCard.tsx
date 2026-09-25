import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, Cell, ReferenceArea } from 'recharts';
import { Haze, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { useState, useEffect } from 'react';
import { SensorDataHistory } from '@/hooks/useMQTTSensorData';
import { fetchAqiHistory, sensorNumericId } from '@/lib/supabase';
import { STORAGE_KEYS } from '@/lib/storage-keys';

type ChartRange = '6h' | '12h' | '24h';
type Pollutant = 'pm25' | 'pm10';

// slotMinutes keeps total bar count fixed at ~30 across every range (rather than
// a fixed bars-per-hour, which would make 24h render 120 hairline-thin bars) —
// all three ranges divide evenly into 30 whole-minute slots.
const RANGE_CONFIG: Record<ChartRange, { hours: number; slotMinutes: number }> = {
  '6h':  { hours: 6,  slotMinutes: 12 },
  '12h': { hours: 12, slotMinutes: 24 },
  '24h': { hours: 24, slotMinutes: 48 },
};
const HOUR_TICK_STEP: Record<ChartRange, number> = { '6h': 1, '12h': 2, '24h': 4 };

// US EPA AQI breakpoints (2024 revision), 24-hour concentration basis — PM2.5 and
// PM10 use different concentration scales for the same category, so each pollutant
// needs its own breakpoint table; colors follow the standard EPA AQI palette.
const AQI_BREAKPOINTS: Record<Pollutant, { max: number; label: string; color: string }[]> = {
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
};

function aqiCategory(pollutant: Pollutant, value: number) {
  const table = AQI_BREAKPOINTS[pollutant];
  return table.find(b => value <= b.max) ?? table[table.length - 1];
}

// WHO 2021 AQG annual guideline values (distinct from the 24-hour guideline)
const WHO_ANNUAL_GUIDELINE: Record<Pollutant, number> = { pm25: 5, pm10: 15 };

const POLLUTANT_LABEL: Record<Pollutant, string> = { pm25: 'PM2.5', pm10: 'PM10' };

interface RawPoint {
  timestamp: number;
  pm25: number | null;
  pm10: number | null;
}

interface ChartPoint {
  timestamp: number;
  timeLabel: string;
  value: number | null;
}

interface AqiCardProps {
  sensorData?: SensorDataHistory[] | null;
  deviceName?: string | null;
  sensorId?: string;
  sensorName?: string;
}

const AqiCard = ({ sensorData, deviceName, sensorId, sensorName }: AqiCardProps) => {
  const numericId = sensorId ? sensorNumericId(sensorId) : '35';
  const pm25SensorId = `p1_${numericId}`;
  const pm10SensorId = `p2_${numericId}`;

  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [rawPoints, setRawPoints] = useState<RawPoint[]>([]);
  const [isFetching, setIsFetching] = useState(false);
  const [chartRange, setChartRange] = useState<ChartRange>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AQI_CHART_RANGE);
    return (saved === '6h' || saved === '12h' || saved === '24h') ? saved : '6h';
  });
  const [selectedMetric, setSelectedMetric] = useState<Pollutant>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AQI_SELECTED_METRIC);
    return (saved === 'pm25' || saved === 'pm10') ? saved : 'pm25';
  });

  useEffect(() => {
    if (!deviceName) { setRawPoints([]); return; }

    const load = async () => {
      setIsFetching(true);
      const result = await fetchAqiHistory(deviceName, pm25SensorId, pm10SensorId, RANGE_CONFIG[chartRange].hours);
      setIsFetching(false);
      if (result.success && result.data) {
        setRawPoints(result.data.map(p => ({ timestamp: p.timestamp, pm25: p.pm25, pm10: p.pm10 })));
      } else {
        setRawPoints([]);
      }
    };

    load();
    const interval = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [deviceName, chartRange, pm25SensorId, pm10SensorId]);

  const handleRangeChange = (v: string) => {
    const r = v as ChartRange;
    setChartRange(r);
    localStorage.setItem(STORAGE_KEYS.AQI_CHART_RANGE, r);
  };

  const handleMetricChange = (m: Pollutant) => {
    setSelectedMetric(m);
    localStorage.setItem(STORAGE_KEYS.AQI_SELECTED_METRIC, m);
  };

  const latest = sensorData && sensorData.length > 0 ? sensorData[0] : null;
  const livePm25 = latest?.met_pm25;
  const livePm10 = latest?.met_pm10;
  const liveSelected = selectedMetric === 'pm25' ? livePm25 : livePm10;
  const liveCategory = liveSelected != null ? aqiCategory(selectedMetric, liveSelected) : null;

  const metrics: Pollutant[] = ['pm25', 'pm10'];
  const selectedIndex = metrics.indexOf(selectedMetric);

  // Bins raw readings into a fixed number of slots spanning the FULL requested
  // range (e.g. 11:00-16:00 for 6h), not just the extent of the data that
  // happens to exist yet — mirrors AmbientCard's slot-skeleton approach.
  // Fixed bar count per range (5 bars/hour for 6h) rather than one bar per
  // raw reading, which is what "bars per hour" controls via slotMinutes.
  const chartData: ChartPoint[] = (() => {
    const { hours: totalHours, slotMinutes } = RANGE_CONFIG[chartRange];
    const slotDurationMs = slotMinutes * 60 * 1000;
    const totalSlots = (totalHours * 60) / slotMinutes;
    const hourTickStep = HOUR_TICK_STEP[chartRange];

    const slotMap = new Map<number, { value: number; diff: number }>();
    rawPoints.forEach((p) => {
      const rawVal = selectedMetric === 'pm25' ? p.pm25 : p.pm10;
      if (rawVal == null) return;
      const slotMs = Math.floor(p.timestamp / slotDurationMs) * slotDurationMs;
      const diff = Math.abs(p.timestamp - slotMs);
      const existing = slotMap.get(slotMs);
      if (!existing || diff < existing.diff) slotMap.set(slotMs, { value: rawVal, diff });
    });

    const now = Date.now();
    const lastSlotMs = Math.floor(now / slotDurationMs) * slotDurationMs;
    const startMs = lastSlotMs - totalHours * 60 * 60 * 1000;

    const points: ChartPoint[] = [];
    for (let i = 0; i <= totalSlots; i++) {
      const slotMs = startMs + i * slotDurationMs;
      const slotTime = new Date(slotMs);
      const entry = slotMap.get(slotMs);
      points.push({
        timestamp: slotMs,
        timeLabel: slotTime.getMinutes() === 0 && slotTime.getHours() % hourTickStep === 0
          ? slotTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
          : '',
        value: entry ? entry.value : null,
      });
    }
    return points;
  })();

  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
      <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group h-full flex flex-col">
        <div className="absolute inset-0 bg-muted/20" />

        <CardHeader className="pb-6 bg-muted/50 relative z-10">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <DialogTrigger asChild>
                <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
                  <Haze className="h-6 w-6 text-primary" />
                </div>
              </DialogTrigger>
              <div>
                <span className="text-xl font-bold text-foreground tracking-tight">Air Quality</span>
                {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
              </div>
            </CardTitle>

            <div className="flex items-center gap-3">
              {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
              {/* Pollutant pills */}
              <div className="relative grid grid-cols-2 bg-white border border-gray-200 rounded-full overflow-hidden">
                <div
                  className="absolute inset-y-0.5 left-0 rounded-full bg-primary shadow-sm"
                  style={{
                    width: 'calc(100% / 2)',
                    transform: `translateX(calc(${selectedIndex} * 100%))`,
                    transition: 'transform 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275)',
                  }}
                />
                {metrics.map((metric) => (
                  <button
                    key={metric}
                    onClick={() => handleMetricChange(metric)}
                    className={`relative z-10 px-3 py-1.5 text-xs text-center transition-colors duration-300 ${
                      selectedMetric === metric ? 'text-primary-foreground font-bold' : 'text-muted-foreground font-medium'
                    }`}
                  >
                    {POLLUTANT_LABEL[metric]}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 relative z-10 flex-1">
          <div className="flex items-baseline gap-3 mt-4">
            <span className="text-3xl font-bold text-foreground">{liveSelected != null ? Math.round(liveSelected) : '—'}</span>
            <span className="text-lg font-medium text-muted-foreground">
              µg/m³{liveCategory && <span style={{ color: liveCategory.color }}> ({liveCategory.label})</span>}
            </span>
          </div>

          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 24, left: 16, bottom: 5 }} barCategoryGap="25%">
                <XAxis
                  dataKey="timestamp"
                  type="number"
                  domain={['dataMin', 'dataMax']}
                  ticks={chartData.filter(p => p.timeLabel).map(p => p.timestamp)}
                  axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                  tickLine={false}
                  tick={{ fontSize: 10, fill: 'hsl(var(--muted-foreground))' }}
                  tickFormatter={(value: number) => {
                    const match = chartData.find(p => p.timestamp === value);
                    return match?.timeLabel || '';
                  }}
                />
                <YAxis axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }} tickLine={false} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} width={30} />
                {(() => {
                  const todayStartMs = new Date().setHours(0, 0, 0, 0);
                  const firstTs = chartData[0]?.timestamp;
                  if (firstTs === undefined || firstTs >= todayStartMs) return null;
                  return (
                    <ReferenceArea x1={firstTs} x2={todayStartMs} fill="#000000" fillOpacity={0.06} stroke="none" />
                  );
                })()}
                <Tooltip
                  contentStyle={{ backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '12px', fontSize: '12px', padding: '4px 10px', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1)' }}
                  content={({ active, payload }) => {
                    if (!active || !payload?.length) return null;
                    const p = payload[0].payload as ChartPoint;
                    if (p.value == null) return null;
                    const cat = aqiCategory(selectedMetric, p.value);
                    return (
                      <div style={{ backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '12px', padding: '4px 10px', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1)' }}>
                        <div style={{ color: cat.color, fontWeight: 600, fontSize: '12px' }}>{Math.round(p.value)} µg/m³ · {cat.label}</div>
                        <div style={{ color: '#6b7280', fontSize: '12px', marginTop: '2px' }}>
                          {new Date(p.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })}
                        </div>
                      </div>
                    );
                  }}
                />
                <Bar dataKey="value" barSize={6} radius={[2, 2, 0, 0]} minPointSize={2}>
                  {chartData.map((p, i) => {
                    const color = p.value != null ? aqiCategory(selectedMetric, p.value).color : '#e5e7eb';
                    return <Cell key={i} fill={color} stroke="transparent" strokeWidth={0} />;
                  })}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="text-sm text-muted-foreground font-medium border-t border-gray-300 pt-4">
            <div className="flex justify-between">
              <span>WHO annual guideline: {WHO_ANNUAL_GUIDELINE[selectedMetric]} µg/m³</span>
              <span>Range: {chartRange}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      <DialogContent className="sm:max-w-sm shadow-2xl border-border bg-card rounded-2xl">
        <DialogHeader className="pb-6">
          <DialogTitle className="text-lg font-semibold text-foreground">Air Quality Settings</DialogTitle>
          <DialogDescription className="text-sm font-medium text-muted-foreground mt-0.5">Configure chart display</DialogDescription>
        </DialogHeader>
        <div className="space-y-6 py-4">
          <div className="space-y-3">
            <Label className="text-sm font-medium text-foreground">Chart Range</Label>
            <Select value={chartRange} onValueChange={handleRangeChange}>
              <SelectTrigger className="border-border"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="6h">6 hours</SelectItem>
                <SelectItem value="12h">12 hours</SelectItem>
                <SelectItem value="24h">24 hours</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-4 pt-2 border-t border-gray-200">
            <p className="text-xs text-muted-foreground">
              US EPA AQI breakpoints (24-hour, 2024 revision) — µg/m³
            </p>
            {(['pm25', 'pm10'] as Pollutant[]).map((pollutant) => (
              <div key={pollutant} className="space-y-1.5">
                <Label className="text-sm font-medium text-foreground">{POLLUTANT_LABEL[pollutant]}</Label>
                {AQI_BREAKPOINTS[pollutant].map((bp, i, arr) => {
                  const prevMax = i === 0 ? 0 : arr[i - 1].max;
                  const range = bp.max === Infinity ? `${prevMax}+` : `${i === 0 ? 0 : (prevMax + 0.1).toFixed(1)}–${bp.max}`;
                  return (
                    <div key={bp.label} className="flex items-center gap-2 text-xs">
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: bp.color }} />
                      <span className="text-foreground flex-1">{bp.label}</span>
                      <span className="text-muted-foreground">{range}</span>
                    </div>
                  );
                })}
              </div>
            ))}
            <p className="text-xs text-muted-foreground pt-1 border-t border-gray-200">
              WHO 2021 annual guideline: PM2.5 {WHO_ANNUAL_GUIDELINE.pm25} µg/m³ · PM10 {WHO_ANNUAL_GUIDELINE.pm10} µg/m³
            </p>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AqiCard;
