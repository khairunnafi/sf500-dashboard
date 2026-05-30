import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, Cell, LabelList } from 'recharts';
import { Umbrella, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useState, useEffect } from 'react';
import { fetchRainDailyTotals, fetchDrySpell, DrySpellResult } from '@/lib/supabase';

interface DayRain {
  date: string;
  total_mm: number;
  dayLabel: string;
  isToday: boolean;
  isFuture: boolean;
}

const WEEK_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

function barColor(mm: number): string {
  if (mm === 0)  return '#d1d5db';
  if (mm < 2)    return '#bbf7d0';
  if (mm < 5)    return '#86efac';
  if (mm < 10)   return '#4ade80';
  if (mm < 20)   return '#22c55e';
  return '#15803d';
}

function utc8DateStr(daysBack: number): string {
  const localMs = Date.now() + 8 * 3600 * 1000 - daysBack * 86400 * 1000;
  const d = new Date(localMs);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function buildWeekSkeleton(): DayRain[] {
  const todayStr = utc8DateStr(0);
  const utc8Now = new Date(Date.now() + 8 * 3600 * 1000);
  const dow = utc8Now.getUTCDay(); // 0=Sun, 1=Mon, ..., 6=Sat
  const daysFromMonday = dow === 0 ? 6 : dow - 1;

  return Array.from({ length: 7 }, (_, i) => {
    const offsetMs = (i - daysFromMonday) * 86400 * 1000;
    const dayUtc8 = new Date(utc8Now.getTime() + offsetMs);
    const dateStr = `${dayUtc8.getUTCFullYear()}-${String(dayUtc8.getUTCMonth() + 1).padStart(2, '0')}-${String(dayUtc8.getUTCDate()).padStart(2, '0')}`;
    return {
      date: dateStr,
      total_mm: 0,
      dayLabel: WEEK_DAYS[i],
      isToday: dateStr === todayStr,
      isFuture: dateStr > todayStr,
    };
  });
}

interface RainCardProps {
  deviceName?: string | null;
  liveRainfall?: number | null;
  sensorId?: string;
  sensorName?: string;
}

const RainCard = ({ deviceName, liveRainfall, sensorName }: RainCardProps) => {
  const [chartData, setChartData] = useState<DayRain[]>(buildWeekSkeleton);
  const [isFetching, setIsFetching] = useState(false);
  const [drySpell, setDrySpell] = useState<DrySpellResult | null>(null);

  useEffect(() => {
    if (!deviceName) {
      setChartData(buildWeekSkeleton());
      setDrySpell(null);
      return;
    }

    const load = async () => {
      setIsFetching(true);
      const [chartResult, dryResult] = await Promise.all([
        fetchRainDailyTotals(deviceName),
        fetchDrySpell(deviceName),
      ]);
      setIsFetching(false);

      const skeleton = buildWeekSkeleton();
      if (!chartResult.success || !chartResult.data) { setChartData(skeleton); }
      else {
        const dataMap = new Map<string, number>();
        chartResult.data.forEach(({ date, total_mm }) => dataMap.set(date, total_mm));
        setChartData(skeleton.map(day => ({ ...day, total_mm: dataMap.get(day.date) ?? 0 })));
      }

      if (dryResult.success) setDrySpell({ dryDays: dryResult.dryDays, lastRainDate: dryResult.lastRainDate, lastRainMm: dryResult.lastRainMm });
    };

    load();
    const iv = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(iv);
  }, [deviceName]);

  const displayData = liveRainfall != null
    ? chartData.map(d => d.isToday ? { ...d, total_mm: Math.max(d.total_mm, liveRainfall) } : d)
    : chartData;

  // Effective dry days — live MQTT overrides DB if it shows rain today
  const effectiveDryDays = (liveRainfall != null && liveRainfall >= 1)
    ? 0
    : drySpell?.dryDays ?? null;

  const dryBadgeLabel = effectiveDryDays === null
    ? null
    : effectiveDryDays === 0
      ? 'Rain today'
      : effectiveDryDays === 1
        ? 'Dry: 1 day'
        : `Dry: ${effectiveDryDays} days`;

const todayTotal = displayData.find(d => d.isToday)?.total_mm ?? 0;
  const weekTotal  = displayData.reduce((sum, d) => d.isFuture ? sum : sum + d.total_mm, 0);
  const weekMax    = displayData.reduce((max, d) => d.isFuture ? max : Math.max(max, d.total_mm), 0);

  return (
    <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group h-full flex flex-col">
      <div className="absolute inset-0 bg-muted/20" />

      <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
              <Umbrella className="h-6 w-6 text-primary" />
            </div>
            <div>
              <span className="text-xl font-bold text-foreground tracking-tight">Rainfall</span>
              {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
            </div>
          </CardTitle>
          <div className="flex items-center gap-2">
            {dryBadgeLabel && (
              <Badge className="bg-primary text-primary-foreground font-semibold px-4 py-2 rounded-full text-sm border-0 cursor-default">
                {dryBadgeLabel}
              </Badge>
            )}
            {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 relative z-10 flex-1">
        <div className="flex items-baseline gap-3 mt-4">
          <span className="text-3xl font-bold text-foreground">{todayTotal.toFixed(1)}</span>
          <span className="text-lg font-medium text-muted-foreground">mm</span>
        </div>

        <div className="h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={displayData} margin={{ top: 10, right: 10, left: 5, bottom: 5 }} barCategoryGap="22%">
              <XAxis
                dataKey="dayLabel"
                axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                tickLine={false}
                height={42}
                tick={({ x, y, payload, index }: any) => {
                  const entry = displayData[index];
                  const isToday = entry?.isToday ?? false;
                  const isFuture = entry?.isFuture ?? false;
                  return (
                    <g transform={`translate(${x},${y})`}>
                      <text
                        x={0} y={0} dy={14}
                        textAnchor="middle"
                        fontSize={11}
                        fontWeight={isToday ? 700 : 400}
                        fill={isFuture ? '#d1d5db' : 'hsl(var(--muted-foreground))'}
                      >
                        {payload.value}
                      </text>
                      {isToday && (
                        <text x={0} y={0} dy={27} textAnchor="middle" fontSize={8} fill="#000" fontWeight={700}>
                          ▲
                        </text>
                      )}
                    </g>
                  );
                }}
              />
              <YAxis
                axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                tickLine={false}
                tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                tickFormatter={(v) => `${v}`}
                width={30}
              />
              <Tooltip
                cursor={{ fill: 'rgba(0,0,0,0.04)' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload as DayRain;
                  if (d.isFuture) return null;
                  return (
                    <div style={{ backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '12px', padding: '4px 10px', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1)' }}>
                      <div style={{ color: '#10B981', fontWeight: '600', fontSize: '12px' }}>{d.total_mm.toFixed(1)} mm</div>
                      <div style={{ color: '#6b7280', fontSize: '12px', marginTop: '2px' }}>{d.dayLabel}</div>
                    </div>
                  );
                }}
              />
              <Bar dataKey="total_mm" radius={[4, 4, 0, 0]} minPointSize={3}>
                <LabelList
                  dataKey="total_mm"
                  position="top"
                  content={({ x, y, width, value }: any) => {
                    const v = Number(value);
                    if (v <= 0 || v !== weekMax) return null;
                    return (
                      <text
                        x={Number(x) + Number(width) / 2}
                        y={Number(y) - 6}
                        textAnchor="middle"
                        fontSize={11}
                        fontWeight={600}
                        fill="hsl(var(--foreground))"
                      >
                        {v.toFixed(1)}
                      </text>
                    );
                  }}
                />
                {displayData.map((d, i) => (
                  <Cell
                    key={i}
                    fill={d.isFuture ? '#e5e7eb' : d.isToday ? 'hsl(var(--primary))' : barColor(d.total_mm)}
                    stroke="transparent"
                    strokeWidth={0}
                  />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="text-sm text-muted-foreground font-medium border-t border-gray-300 pt-4">
          <div className="flex justify-between">
            <span>This week: {weekTotal.toFixed(1)}mm</span>
            <span>Range: 7d</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

export default RainCard;
