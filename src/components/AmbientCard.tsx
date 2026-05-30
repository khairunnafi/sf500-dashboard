import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip } from 'recharts';
import { CloudSun, AlertTriangle, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { useState, useEffect } from 'react';
import { SensorDataHistory } from '@/hooks/useMQTTSensorData';
import { fetchAmbientHistory, History24hData } from '@/lib/supabase';
import { STORAGE_KEYS } from '@/lib/storage-keys';

type ChartRange = '6h' | '12h' | '24h';
type AmbientMetric = 'temp' | 'humid' | 'lux';
type DataFormat = 'raw' | 'averaging';

const RANGE_CONFIG: Record<ChartRange, { hours: number; slotMinutes: number }> = {
  '6h':  { hours: 6,  slotMinutes: 5  },
  '12h': { hours: 12, slotMinutes: 15 },
  '24h': { hours: 24, slotMinutes: 30 },
};

const METRIC_CONFIG: Record<AmbientMetric, { label: string; sensorId: 'at_20' | 'ah_20' | 'al_20'; unit: string }> = {
  temp:  { label: 'Temp',  sensorId: 'at_20', unit: '°C'  },
  humid: { label: 'Humid', sensorId: 'ah_20', unit: '%'   },
  lux:   { label: 'Lux',   sensorId: 'al_20', unit: 'lux' },
};

interface ChartPoint {
  timestamp: number;
  timeLabel: string;
  value: number | null;
  trend: number | null;
}

const TREND_WINDOW = 5;

interface AmbientCardProps {
  sensorData?: SensorDataHistory[] | null;
  deviceName?: string | null;
  loading?: boolean;
  error?: string | null;
  isConnected?: boolean;
  sensorId?: string;
  sensorName?: string;
}

const AmbientCard = ({
  sensorData,
  deviceName,
  loading = false,
  error = null,
  sensorName,
}: AmbientCardProps) => {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [historyData, setHistoryData] = useState<History24hData[] | null>(null);
  const [chartRange, setChartRange] = useState<ChartRange>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AMBIENT_CHART_RANGE);
    return (saved === '6h' || saved === '12h' || saved === '24h') ? saved : '6h';
  });
  const [selectedMetric, setSelectedMetric] = useState<AmbientMetric>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AMBIENT_SELECTED_METRIC);
    return (saved === 'temp' || saved === 'humid' || saved === 'lux') ? saved : 'temp';
  });
  const [dataFormat, setDataFormat] = useState<DataFormat>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.AMBIENT_DATA_FORMAT);
    return (saved === 'raw' || saved === 'averaging') ? saved : 'averaging';
  });

  const { sensorId: metricSensorId, unit } = METRIC_CONFIG[selectedMetric];
  const metrics: AmbientMetric[] = ['temp', 'humid', 'lux'];
  const selectedIndex = metrics.indexOf(selectedMetric);

  useEffect(() => {
    if (!deviceName) {
      setHistoryData(null);
      return;
    }

    setHistoryData(null);
    const { hours } = RANGE_CONFIG[chartRange];

    const loadHistory = async () => {
      try {
        const result = await fetchAmbientHistory(deviceName, metricSensorId, hours);
        if (result.success && result.data) {
          setHistoryData(result.data);
        } else {
          setHistoryData(null);
        }
      } catch {
        setHistoryData(null);
      }
    };

    loadHistory();
    const interval = setInterval(loadHistory, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [deviceName, chartRange, metricSensorId]);

  const refetch = () => {
    if (deviceName) {
      const { hours } = RANGE_CONFIG[chartRange];
      fetchAmbientHistory(deviceName, metricSensorId, hours).then(result => {
        if (result.success && result.data) setHistoryData(result.data);
      });
    }
  };

  const chartData: ChartPoint[] = (() => {
    const { hours: totalHours, slotMinutes: intervalMinutes } = RANGE_CONFIG[chartRange];
    const intervalsPerHour = 60 / intervalMinutes;
    const totalSlots = totalHours * intervalsPerHour;

    const getRawValue = (item: SensorDataHistory): number | null => {
      if (selectedMetric === 'temp')  return item.amb_temp  ?? null;
      if (selectedMetric === 'humid') return item.amb_humid ?? null;
      return item.amb_lux ?? null;
    };

    const dataSource = historyData || (sensorData ? sensorData.map(item => ({
      device: '',
      sensor_id: metricSensorId,
      value: getRawValue(item),
      linechart: null,
      local_ts: item.updated_at,
    })) : []);

    const slotDurationMs = intervalMinutes * 60 * 1000;
    const slotMap = new Map<number, { value: number; diff: number }>();

    dataSource.forEach((item) => {
      const rawVal = typeof item.value === 'number' ? item.value : parseFloat(item.value as string);
      if (rawVal == null || isNaN(rawVal)) return;
      const readingMs = new Date(item.local_ts).getTime();
      const slotMs = Math.floor(readingMs / slotDurationMs) * slotDurationMs;
      const diff = Math.abs(readingMs - slotMs);
      const existing = slotMap.get(slotMs);
      if (!existing || diff < existing.diff) slotMap.set(slotMs, { value: rawVal, diff });
    });

    const now = new Date();
    const lastSlotMs = Math.floor(now.getTime() / slotDurationMs) * slotDurationMs;
    const startMs = lastSlotMs - totalHours * 60 * 60 * 1000;

    const points: Omit<ChartPoint, 'trend'>[] = [];
    for (let i = 0; i <= totalSlots; i++) {
      const slotMs = startMs + i * slotDurationMs;
      const slotTime = new Date(slotMs);
      const entry = slotMap.get(slotMs);
      points.push({
        timestamp: slotMs,
        timeLabel: slotTime.getMinutes() === 0
          ? slotTime.toLocaleTimeString('en-US', { hour: 'numeric' })
          : '',
        value: entry ? Number(entry.value.toFixed(selectedMetric === 'lux' ? 0 : 1)) : null,
      });
    }

    // 5-point moving average — partial window at the start, null where value is null
    return points.map((point, i, arr): ChartPoint => {
      if (point.value === null) return { ...point, trend: null };
      const vals: number[] = [];
      for (let j = Math.max(0, i - TREND_WINDOW + 1); j <= i; j++) {
        if (arr[j].value !== null) vals.push(arr[j].value as number);
      }
      const avg = vals.reduce((a, b) => a + b, 0) / vals.length;
      return { ...point, trend: Number(avg.toFixed(selectedMetric === 'lux' ? 0 : 1)) };
    });
  })();

  const latest = sensorData && sensorData.length > 0 ? sensorData[0] : null;

  const formatHeroValue = (metric: AmbientMetric): string => {
    if (!latest) return '—';
    if (metric === 'temp')  return latest.amb_temp  != null ? latest.amb_temp.toFixed(1)  : '—';
    if (metric === 'humid') return latest.amb_humid != null ? latest.amb_humid.toFixed(1) : '—';
    if (latest.amb_lux == null) return '—';
    return latest.amb_lux >= 1000 ? `${(latest.amb_lux / 1000).toFixed(1)}k` : `${Math.round(latest.amb_lux)}`;
  };

  const heroValue = formatHeroValue(selectedMetric);

  const otherMetrics = ((['temp', 'humid', 'lux'] as AmbientMetric[]).filter(m => m !== selectedMetric));
  const footerLeft = otherMetrics.map(m => {
    const val = formatHeroValue(m);
    const { label, unit: u } = METRIC_CONFIG[m];
    return `${label}: ${val}${val !== '—' ? (m === 'lux' ? ` ${u}` : u) : ''}`;
  }).join(' · ');

  const handleMetricChange = (metric: AmbientMetric) => {
    setSelectedMetric(metric);
    localStorage.setItem(STORAGE_KEYS.AMBIENT_SELECTED_METRIC, metric);
  };

  const handleRangeChange = (v: string) => {
    const r = v as ChartRange;
    setChartRange(r);
    localStorage.setItem(STORAGE_KEYS.AMBIENT_CHART_RANGE, r);
  };

  const handleDataFormatChange = (v: string) => {
    const f = v as DataFormat;
    setDataFormat(f);
    localStorage.setItem(STORAGE_KEYS.AMBIENT_DATA_FORMAT, f);
  };

  if (loading) {
    return (
      <Card className="shadow border border-gray-300 bg-card backdrop-blur-sm rounded-2xl overflow-hidden">
        <CardHeader className="pb-6 bg-muted/50">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
                <CloudSun className="h-6 w-6 text-primary" />
              </div>
              <div>
                <span className="text-xl font-bold text-foreground tracking-tight">Ambient</span>
                {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
              </div>
            </CardTitle>
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-12">
          <div className="text-center">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">Loading ambient data...</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  if (error) {
    return (
      <Card className="shadow border border-destructive/20 bg-card backdrop-blur-sm rounded-2xl overflow-hidden">
        <CardHeader className="pb-6 bg-destructive/5 border-b border-destructive/20">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
                <CloudSun className="h-6 w-6 text-primary" />
              </div>
              <div>
                <span className="text-xl font-bold text-foreground tracking-tight">Ambient</span>
                {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
              </div>
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-12">
          <div className="text-center">
            <AlertTriangle className="h-8 w-8 text-destructive mx-auto mb-4" />
            <p className="text-destructive mb-4">Failed to load ambient data</p>
            <Button onClick={refetch} variant="outline" className="border-destructive/20 text-destructive hover:bg-destructive/10">
              Retry
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
      <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group h-full flex flex-col">
        {/* Background overlay */}
        <div className="absolute inset-0 bg-muted/20"></div>

        <CardHeader className="pb-6 bg-muted/50 relative z-10">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <DialogTrigger asChild>
                <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
                  <CloudSun className="h-6 w-6 text-primary" />
                </div>
              </DialogTrigger>
              <div>
                <span className="text-xl font-bold text-foreground tracking-tight">Ambient</span>
                {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
              </div>
            </CardTitle>

            {/* Metric radio pills */}
            <div className="relative grid grid-cols-3 bg-white border border-gray-200 rounded-full overflow-hidden">
              {/* sliding green pill */}
              <div
                className="absolute inset-y-0.5 left-0 rounded-full bg-primary shadow-sm"
                style={{
                  width: 'calc(100% / 3)',
                  transform: `translateX(calc(${selectedIndex} * 100%))`,
                  transition: 'transform 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275)',
                }}
              />
              {metrics.map((metric) => (
                <button
                  key={metric}
                  onClick={() => handleMetricChange(metric)}
                  className={`relative z-10 px-3 py-1.5 text-xs text-center transition-colors duration-300 ${
                    selectedMetric === metric
                      ? 'text-primary-foreground font-bold'
                      : 'text-muted-foreground font-medium'
                  }`}
                >
                  {METRIC_CONFIG[metric].label}
                </button>
              ))}
            </div>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 relative z-10 flex-1">
          <div className="flex items-baseline gap-3 mt-4">
            <span className="text-3xl font-bold text-foreground">
              {heroValue}
            </span>
            <span className="text-lg font-medium text-muted-foreground">{unit}</span>
          </div>

          <div className="h-48 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={chartData} margin={{ top: 10, right: 30, left: 5, bottom: 5 }}>
                <XAxis
                  dataKey="timestamp"
                  type="number"
                  domain={['dataMin', 'dataMax']}
                  ticks={chartData.filter(item => item.timeLabel).map(item => item.timestamp)}
                  axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                  tickFormatter={(value: number) => {
                    const match = chartData.find(item => item.timestamp === value);
                    return match?.timeLabel || '';
                  }}
                />
                <YAxis
                  domain={(() => {
                    const dataVals = chartData.map(d => d.value).filter((v): v is number => v !== null && v !== undefined);
                    if (!dataVals.length) return ['auto', 'auto'] as ['auto', 'auto'];
                    const lo = Math.min(...dataVals);
                    const hi = Math.max(...dataVals);
                    const pad = Math.max(0.5, (hi - lo) * 0.12);
                    return [lo - pad, hi + pad] as [number, number];
                  })()}
                  axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                  tickLine={false}
                  tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                  tickFormatter={(value) => {
                    if (selectedMetric === 'lux') {
                      return value >= 1000 ? `${(value / 1000).toFixed(0)}k` : `${Math.round(value)}`;
                    }
                    return value.toFixed(1);
                  }}
                  ticks={(() => {
                    const dataVals = chartData.map(d => d.value).filter((v): v is number => v !== null && v !== undefined);
                    if (!dataVals.length) return undefined;
                    const lo = Math.min(...dataVals);
                    const hi = Math.max(...dataVals);
                    const pad = Math.max(0.5, (hi - lo) * 0.12);
                    const yMin = lo - pad;
                    const yMax = hi + pad;
                    const range = yMax - yMin;
                    const candidates = selectedMetric === 'lux'
                      ? [100, 200, 500, 1000, 2000, 5000, 10000]
                      : [0.5, 1, 2, 5, 10, 20, 50];
                    const interval = candidates.find(c => c >= range / 5) ?? candidates[candidates.length - 1];
                    const ticks: number[] = [];
                    const first = Math.ceil(yMin / interval) * interval;
                    for (let t = first; t <= yMax + 1e-9; t = parseFloat((t + interval).toFixed(6))) ticks.push(parseFloat(t.toFixed(6)));
                    return ticks;
                  })()}
                  width={45}
                />
                <Tooltip
                  contentStyle={{
                    backgroundColor: 'white',
                    border: '1px solid #e5e7eb',
                    borderRadius: '12px',
                    fontSize: '12px',
                    padding: '4px 10px',
                    boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
                  }}
                  content={({ active, payload, label }) => {
                    if (active && payload && payload.length) {
                      const raw = typeof payload[0].value === 'number'
                        ? payload[0].value
                        : parseFloat(payload[0].value as string) || 0;
                      let display = '';
                      if (selectedMetric === 'lux') {
                        display = raw >= 1000 ? `${(raw / 1000).toFixed(1)}k lux` : `${Math.round(raw)} lux`;
                      } else if (selectedMetric === 'humid') {
                        display = `${Math.round(raw)}%`;
                      } else {
                        display = `${raw.toFixed(1)} °C`;
                      }
                      const formattedTime = label
                        ? new Date(label).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
                        : '';
                      return (
                        <div style={{
                          backgroundColor: 'white',
                          border: '1px solid #e5e7eb',
                          borderRadius: '12px',
                          padding: '4px 10px',
                          boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)',
                        }}>
                          <div style={{ color: '#10B981', fontWeight: '600', fontSize: '12px' }}>
                            {METRIC_CONFIG[selectedMetric].label}: {display}
                          </div>
                          <div style={{ color: '#6b7280', fontSize: '12px', marginTop: '2px' }}>
                            {formattedTime}
                          </div>
                        </div>
                      );
                    }
                    return null;
                  }}
                />
                <Line
                  type="monotone"
                  dataKey={dataFormat === 'averaging' ? 'trend' : 'value'}
                  stroke="hsl(var(--primary))"
                  strokeWidth={3}
                  dot={false}
                  activeDot={{ r: 5, fill: 'hsl(var(--primary))', stroke: 'hsl(var(--primary))', strokeWidth: 2 }}
                  connectNulls={dataFormat === 'raw'}
                />
                {/* Pulse dot always anchored to the latest raw value */}
                <Line
                  key="pulse-dot"
                  type="monotone"
                  dataKey="value"
                  stroke="transparent"
                  strokeWidth={0}
                  dot={(props: any) => {
                    const { cx, cy, index } = props;
                    if (index === chartData.length - 1) {
                      return (
                        <circle
                          key={`pulse-${index}`}
                          cx={cx}
                          cy={cy}
                          r={4}
                          fill="hsl(var(--primary))"
                          stroke="hsl(var(--primary))"
                          strokeWidth={1}
                          className="animate-pulse opacity-80"
                        />
                      );
                    }
                    return null;
                  }}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>

          <div className="text-sm text-muted-foreground font-medium border-t border-gray-300 pt-4">
            <div className="flex justify-between">
              <span>{footerLeft}</span>
              <span>Range: {chartRange}</span>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Chart Range Settings Dialog */}
      <DialogContent className="sm:max-w-sm shadow-2xl border-border bg-card rounded-2xl">
        <DialogHeader className="pb-6">
          <DialogTitle className="flex flex-col text-xl font-bold text-foreground">
            <span className="text-lg font-semibold text-foreground">Ambient Settings</span>
            <span className="text-sm font-medium text-muted-foreground mt-0.5">Configure chart display</span>
          </DialogTitle>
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

          <div className="space-y-3">
            <Label className="text-sm font-medium text-foreground">Data Format</Label>
            <Select value={dataFormat} onValueChange={handleDataFormatChange}>
              <SelectTrigger className="border-border"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="averaging">Averaging</SelectItem>
                <SelectItem value="raw">Raw</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="flex gap-3">
            <Button
              variant="outline"
              onClick={() => setIsDialogOpen(false)}
              className="flex-1 border-slate-300"
            >
              Close
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default AmbientCard;
