import { BarChart, Bar, XAxis, YAxis, ResponsiveContainer, Tooltip, ReferenceLine, Cell } from 'recharts';
import { Volume2, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog';
import { useState, useEffect } from 'react';
import { SensorDataHistory } from '@/hooks/useMQTTSensorData';
import { fetchNoiseDailyRange, sensorNumericId } from '@/lib/supabase';

interface DayNoise {
  date: string;
  range: [number, number]; // [min_db, max_db] — rendered as a min-max capsule
  avg_db: number;
  hasData: boolean;
  dayLabel: string;
  isToday: boolean;
}

const DOW_LABELS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

// Anchored to real published standards rather than interpolated guesses:
// - WHO: daytime community noise should not exceed 50 dB LAeq (avoids moderate annoyance)
// - NIOSH: Recommended Exposure Limit 85 dB (8h TWA) — hearing-protection threshold
// - OSHA: Permissible Exposure Limit 90 dB TWA — the legal occupational limit
// "Low" intentionally has no fixed color — it renders with the theme's primary
// color, matching the "Normal" badge on EC/WL/Rain cards elsewhere in this app.
const NOISE_LEVELS: { max: number; label: string; color: string | null }[] = [
  { max: 50,  label: 'Low',      color: null },
  { max: 85,  label: 'Moderate', color: '#eab308' },
  { max: 90,  label: 'Warning',  color: '#f97316' },
  { max: Infinity, label: 'High', color: '#ef4444' },
];

function noiseLevel(db: number) {
  return NOISE_LEVELS.find(l => db < l.max) ?? NOISE_LEVELS[NOISE_LEVELS.length - 1];
}

function utc8DateForOffset(daysBack: number): Date {
  return new Date(Date.now() + 8 * 3600 * 1000 - daysBack * 86400 * 1000);
}

function utc8DateStr(daysBack: number): string {
  const d = utc8DateForOffset(daysBack);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatDateLabel(dateStr: string): string {
  const [, month, day] = dateStr.split('-').map(Number);
  return `${day} ${MONTH_LABELS[month - 1]}`;
}

// Rolling 7-day window ending today — today is always the rightmost bar,
// unlike a fixed Mon-Sun calendar week (no "future" placeholder days needed).
function buildRollingWeek(): DayNoise[] {
  const todayStr = utc8DateStr(0);
  return Array.from({ length: 7 }, (_, i) => {
    const daysBack = 6 - i;
    const d = utc8DateForOffset(daysBack);
    const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    return {
      date: dateStr,
      range: [0, 0] as [number, number],
      avg_db: 0,
      hasData: false,
      dayLabel: DOW_LABELS[d.getUTCDay()],
      isToday: dateStr === todayStr,
    };
  });
}

interface NoiseCardProps {
  deviceName?: string | null;
  sensorData?: SensorDataHistory[] | null;
  sensorId?: string;
  sensorName?: string;
}

const NoiseCard = ({ deviceName, sensorData, sensorId, sensorName }: NoiseCardProps) => {
  const numericId = sensorId ? sensorNumericId(sensorId) : '35';
  const noSensorId = `no_${numericId}`;

  const [chartData, setChartData] = useState<DayNoise[]>(buildRollingWeek);
  const [isFetching, setIsFetching] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);

  useEffect(() => {
    if (!deviceName) { setChartData(buildRollingWeek()); return; }

    const load = async () => {
      setIsFetching(true);
      const result = await fetchNoiseDailyRange(deviceName, noSensorId);
      setIsFetching(false);

      const skeleton = buildRollingWeek();
      if (!result.success || !result.data) { setChartData(skeleton); return; }
      const dataMap = new Map(result.data.map(d => [d.date, d]));
      setChartData(skeleton.map(day => {
        const found = dataMap.get(day.date);
        if (!found || (found.min_db === 0 && found.max_db === 0)) return day;
        return { ...day, range: [found.min_db, found.max_db], avg_db: found.avg_db, hasData: true };
      }));
    };

    load();
    const iv = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(iv);
  }, [deviceName, noSensorId]);

  const latest = sensorData && sensorData.length > 0 ? sensorData[0] : null;
  const liveDb = latest?.met_noise ?? null;
  const level = liveDb != null ? noiseLevel(liveDb) : null;

  const daysWithData = chartData.filter(d => d.hasData);
  const weekAvg = daysWithData.length > 0 ? daysWithData.reduce((sum, d) => sum + d.avg_db, 0) / daysWithData.length : 0;

  const activeLevelIndex = level ? NOISE_LEVELS.indexOf(level) : null;

  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
    <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group h-full flex flex-col">
      <div className="absolute inset-0 bg-muted/20" />

      <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <DialogTrigger asChild>
              <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
                <Volume2 className="h-6 w-6 text-primary" />
              </div>
            </DialogTrigger>
            <div>
              <span className="text-xl font-bold text-foreground tracking-tight">Noise Level</span>
              {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
            </div>
          </CardTitle>
          <div className="flex items-center gap-2">
            {level && (
              <Badge
                style={level.color ? { backgroundColor: level.color } : undefined}
                className={`font-semibold px-4 py-2 rounded-full text-sm border-0 cursor-default ${level.color ? 'text-white' : 'bg-primary text-primary-foreground'}`}
              >
                {level.label}
              </Badge>
            )}
            {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6 relative z-10 flex-1">
        <div className="flex items-baseline gap-3 mt-4">
          <span className="text-3xl font-bold text-foreground">{liveDb != null ? liveDb.toFixed(1) : '—'}</span>
          <span className="text-lg font-medium text-muted-foreground">dB</span>
        </div>

        <div className="h-48 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chartData} margin={{ top: 24, right: 10, left: 5, bottom: 5 }} barCategoryGap="35%">
              <XAxis
                dataKey="dayLabel"
                axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                tickLine={false}
                height={42}
                tick={({ x, y, payload, index }: any) => {
                  const entry = chartData[index];
                  const isToday = entry?.isToday ?? false;
                  return (
                    <g transform={`translate(${x},${y})`}>
                      <text x={0} y={0} dy={14} textAnchor="middle" fontSize={11} fontWeight={isToday ? 700 : 400} fill="hsl(var(--muted-foreground))">
                        {payload.value}
                      </text>
                      {isToday && <text x={0} y={0} dy={27} textAnchor="middle" fontSize={8} fill="#000" fontWeight={700}>▲</text>}
                    </g>
                  );
                }}
              />
              <YAxis axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }} tickLine={false} tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }} width={30} />
              <ReferenceLine y={weekAvg} stroke="#166534" strokeDasharray="3 3" strokeWidth={1} />
              <Tooltip
                cursor={{ fill: 'rgba(0,0,0,0.04)' }}
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const d = payload[0].payload as DayNoise;
                  if (!d.hasData) return null;
                  return (
                    <div style={{ backgroundColor: 'white', border: '1px solid #e5e7eb', borderRadius: '12px', padding: '4px 10px', boxShadow: '0 10px 15px -3px rgba(0,0,0,0.1)' }}>
                      <div style={{ color: '#166534', fontWeight: '600', fontSize: '12px' }}>{d.range[0].toFixed(1)}–{d.range[1].toFixed(1)} dB</div>
                      <div style={{ color: '#6b7280', fontSize: '12px', marginTop: '2px' }}>{d.dayLabel}</div>
                    </div>
                  );
                }}
              />
              <Bar dataKey="range" barSize={14} radius={7} minPointSize={4}>
                {chartData.map((d, i) => (
                  <Cell key={i} fill={!d.hasData ? '#e5e7eb' : '#166534'} stroke="transparent" strokeWidth={0} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="text-sm text-muted-foreground font-medium border-t border-gray-300 pt-4">
          <div className="flex justify-between">
            <span>7-day avg: {weekAvg.toFixed(1)} dB</span>
            <span>{formatDateLabel(chartData[0].date)} - {formatDateLabel(chartData[6].date)}</span>
          </div>
        </div>
      </CardContent>
    </Card>

    <DialogContent className="sm:max-w-sm shadow-2xl border-border bg-card rounded-2xl">
      <DialogHeader className="pb-2">
        <DialogTitle className="text-lg font-semibold text-foreground">Noise Level Guide</DialogTitle>
        <DialogDescription className="text-sm font-medium text-muted-foreground mt-0.5">
          {liveDb != null ? `Current reading: ${liveDb.toFixed(1)} dB` : 'No live reading yet'}
        </DialogDescription>
      </DialogHeader>

      <div className="pt-6 pb-2">
        {activeLevelIndex !== null && (
          <div className="relative h-2" style={{ marginLeft: `${activeLevelIndex * 25}%`, width: '25%' }}>
            <div className="absolute left-1/2 -translate-x-1/2 -top-1 w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[8px] border-t-foreground" />
          </div>
        )}
        <div className="flex h-8 rounded-full overflow-hidden">
          {NOISE_LEVELS.map((lvl) => (
            <div
              key={lvl.label}
              className={`flex-1 ${lvl.color ? '' : 'bg-primary'}`}
              style={lvl.color ? { backgroundColor: lvl.color } : undefined}
            />
          ))}
        </div>
        <div className="flex mt-2">
          {NOISE_LEVELS.map((lvl) => (
            <div key={lvl.label} className="flex-1 text-center text-xs font-medium text-muted-foreground">
              {lvl.label}
            </div>
          ))}
        </div>
      </div>

      <div className="text-xs text-muted-foreground space-y-1 pt-2 border-t border-gray-200">
        <p>Low: below 50 dB (WHO daytime community-noise guideline)</p>
        <p>Moderate: 50–85 dB</p>
        <p>Warning: 85–90 dB (NIOSH recommended exposure limit)</p>
        <p>High: 90 dB and above (OSHA permissible exposure limit)</p>
      </div>
    </DialogContent>
    </Dialog>
  );
};

export default NoiseCard;
