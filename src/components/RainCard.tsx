import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, Cell, LabelList } from 'recharts';
import { Umbrella, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useState, useEffect } from 'react';
import { fetchRainDailyTotals } from '@/lib/supabase';

interface DayRain {
  date: string;
  total_mm: number;
  dayLabel: string;
  isToday: boolean;
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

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

function buildSkeleton(): DayRain[] {
  const todayStr = utc8DateStr(0);
  return Array.from({ length: 7 }, (_, i) => {
    const daysBack = 6 - i;
    const date = utc8DateStr(daysBack);
    const d = new Date(Date.now() + 8 * 3600 * 1000 - daysBack * 86400 * 1000);
    return { date, total_mm: 0, dayLabel: date === todayStr ? 'Today' : DAY_NAMES[d.getUTCDay()], isToday: date === todayStr };
  });
}

interface RainCardProps {
  deviceName?: string | null;
  liveRainfall?: number | null;
  sensorId?: string;
  sensorName?: string;
}

const RainCard = ({ deviceName, liveRainfall, sensorName }: RainCardProps) => {
  const [chartData, setChartData] = useState<DayRain[]>(buildSkeleton);
  const [isFetching, setIsFetching] = useState(false);

  useEffect(() => {
    if (!deviceName) {
      setChartData(buildSkeleton());
      return;
    }

    const load = async () => {
      setIsFetching(true);
      const result = await fetchRainDailyTotals(deviceName);
      setIsFetching(false);
      if (!result.success || !result.data) { setChartData(buildSkeleton()); return; }
      const todayStr = utc8DateStr(0);
      setChartData(result.data.map(({ date, total_mm }) => {
        const d = new Date(date + 'T00:00:00Z');
        return { date, total_mm, dayLabel: date === todayStr ? 'Today' : DAY_NAMES[d.getUTCDay()], isToday: date === todayStr };
      }));
    };

    load();
    const iv = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(iv);
  }, [deviceName]);

  // Live MQTT reading is the authoritative "today" value (rain is a cumulative daily
  // counter that resets at midnight), so it updates instantly without waiting for the
  // 5-min Supabase upload + 5-min card poll. Other days stay sourced from Supabase.
  const displayData = liveRainfall != null
    ? chartData.map(d => d.isToday ? { ...d, total_mm: Math.max(d.total_mm, liveRainfall) } : d)
    : chartData;

  const todayTotal = displayData.find(d => d.isToday)?.total_mm ?? 0;
  const weekTotal  = displayData.reduce((sum, d) => sum + d.total_mm, 0);
  const weekMax    = displayData.reduce((max, d) => Math.max(max, d.total_mm), 0);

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
          {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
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
                tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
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
                  content={({ x, y, width, value }) => {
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
                    fill={d.isToday ? 'hsl(var(--primary))' : barColor(d.total_mm)}
                    stroke={d.isToday ? 'hsl(var(--primary))' : 'transparent'}
                    strokeWidth={d.isToday ? 2 : 0}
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
