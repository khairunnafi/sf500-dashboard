import { useState, useEffect } from 'react';
import { Waves, AlertTriangle, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { SensorDataHistory } from '@/hooks/useMQTTSensorData';
import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip, ReferenceArea } from 'recharts';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { fetchWaterLevelHistory, History24hData, logActivity } from '@/lib/supabase';
import { STORAGE_KEYS } from '@/lib/storage-keys';

type ChartRange = '6h' | '12h' | '24h';

const RANGE_CONFIG: Record<ChartRange, { hours: number; slotMinutes: number }> = {
  '6h':  { hours: 6,  slotMinutes: 5  },
  '12h': { hours: 12, slotMinutes: 15 },
  '24h': { hours: 24, slotMinutes: 30 },
};

interface WLChartData {
  timestamp: number;
  timeLabel: string;
  value: number | null;
}

// (maxCapacity / maxHeight) × depth — works for any tank shape
function calcVolume(depthMm: number, maxCapacityL: number, maxHeightMm: number): number {
  if (depthMm <= 0 || maxCapacityL <= 0 || maxHeightMm <= 0) return 0;
  return (maxCapacityL / maxHeightMm) * depthMm;
}

function niceTickInterval(range: number): number {
  const candidates = [0.1, 0.2, 0.5, 1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000];
  const target = range / 5;
  return candidates.find(c => c >= target) ?? 1000;
}

interface WaterLevelCardProps {
  tankHeightMm?: number;
  maxCapacityLitres?: number;
  lowThreshold?: number;
  onTankConfigChange?: (heightMm: number, capacityLitres: number) => void;
  sensorData?: SensorDataHistory[] | null;
  deviceName?: string | null;
  loading?: boolean;
  error?: string | null;
  isConnected?: boolean;
  sensorId?: string;
  sensorName?: string;
}

const WaterLevelCard = ({
  tankHeightMm = 320,
  maxCapacityLitres = 0,
  lowThreshold = 20,
  onTankConfigChange,
  sensorData,
  deviceName,
  loading = false,
  error = null,
  isConnected = false,
  sensorId,
  sensorName,
}: WaterLevelCardProps) => {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [heightInput, setHeightInput] = useState(tankHeightMm.toString());
  const [maxCapacityInput, setMaxCapacityInput] = useState(maxCapacityLitres > 0 ? maxCapacityLitres.toString() : '');
  const [historyData, setHistoryData] = useState<History24hData[] | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [chartRange, setChartRange] = useState<ChartRange>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.WL_CHART_RANGE);
    return (saved === '6h' || saved === '12h' || saved === '24h') ? saved : '6h';
  });
  const { toast } = useToast();

  useEffect(() => {
    if (!deviceName) { setHistoryData(null); return; }
    setHistoryData(null); // clear stale chart data immediately on device/range change
    const { hours } = RANGE_CONFIG[chartRange];
    const load = async () => {
      setHistoryLoading(true);
      try {
        const result = await fetchWaterLevelHistory(deviceName, hours, sensorId);
        setHistoryData(result.success && result.data ? result.data : null);
      } catch { setHistoryData(null); }
      finally { setHistoryLoading(false); }
    };
    load();
    const interval = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [deviceName, chartRange, sensorId]);

  const chartData: WLChartData[] = (() => {
    const { hours: totalHours, slotMinutes: intervalMinutes } = RANGE_CONFIG[chartRange];
    const totalSlots = totalHours * (60 / intervalMinutes);
    const source = historyData || [];

    const slotDurationMs = intervalMinutes * 60 * 1000;
    const slotMap = new Map<number, { value: number; diff: number }>();
    source.forEach(item => {
      const readingMs = new Date(item.local_ts).getTime();
      const slotMs = Math.floor(readingMs / slotDurationMs) * slotDurationMs;
      const diff = Math.abs(readingMs - slotMs);
      const value = typeof item.value === 'number' ? item.value : parseFloat(item.value);
      const existing = slotMap.get(slotMs);
      if (!existing || diff < existing.diff) slotMap.set(slotMs, { value, diff });
    });

    const now = new Date();
    const lastSlotMs = Math.floor(now.getTime() / slotDurationMs) * slotDurationMs;
    const startMs = lastSlotMs - totalHours * 60 * 60 * 1000;

    const hourTickStep = chartRange === '6h' ? 1 : chartRange === '12h' ? 2 : 4;
    const points: WLChartData[] = [];
    for (let i = 0; i <= totalSlots; i++) {
      const slotMs = startMs + i * slotDurationMs;
      const slotTime = new Date(slotMs);
      const entry = slotMap.get(slotMs);
      points.push({
        timestamp: slotMs,
        timeLabel: slotTime.getMinutes() === 0 && slotTime.getHours() % hourTickStep === 0
          ? slotTime.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false })
          : '',
        value: entry ? parseFloat(calcVolume(entry.value, maxCapacityLitres, tankHeightMm).toFixed(2)) : null,
      });
    }
    return points;
  })();

  const refetch = () => { window.location.reload(); };

  // Multi-tank devices carry a per-sensor-ID map; single-tank/legacy-firmware
  // devices only ever populate the scalar `waterlevel` (the primary sensor).
  // A Modbus ID like "wl_13" needs the bare "13" to key into that map. When the
  // map exists but has no entry for THIS tank, the tank isn't reporting — show no
  // reading rather than borrowing the primary tank's scalar.
  const bareSensorId = sensorId?.startsWith('wl_') ? sensorId.slice(3).replace(/^0+(?=\d)/, '') : sensorId;
  const latestSample = sensorData && sensorData.length > 0 ? sensorData[0] : null;
  const latestReadingHeight = !latestSample
    ? null
    : latestSample.waterlevelsBySensorId
      ? (bareSensorId ? (latestSample.waterlevelsBySensorId[bareSensorId] ?? null) : null)
      : latestSample.waterlevel;

  const level = latestReadingHeight !== null && tankHeightMm
    ? Number(((latestReadingHeight / tankHeightMm) * 100).toFixed(1))
    : 0;
  const waterLevelMm = latestReadingHeight;

  const isLow = level < lowThreshold;
  const isCritical = level < 10;

  const vol = (depthMm: number) => calcVolume(depthMm, maxCapacityLitres, tankHeightMm);
  const currentVolume = waterLevelMm !== null && maxCapacityLitres > 0 ? vol(waterLevelMm) : null;
  const maxVolume = maxCapacityLitres > 0 ? vol(tankHeightMm) : null;
  const freeVolume = waterLevelMm !== null && maxCapacityLitres > 0 ? vol(Math.max(tankHeightMm - waterLevelMm, 0)) : null;
  const lowThresholdVolume = maxCapacityLitres > 0 ? vol((lowThreshold / 100) * tankHeightMm) : null;
  const criticalVolume = maxCapacityLitres > 0 ? vol(0.1 * tankHeightMm) : null;

  const getStatusColor = () => {
    if (isCritical) return 'destructive';
    if (isLow) return 'warning';
    return 'success';
  };

  const getStatusLabel = () => {
    if (isCritical) return 'Critical';
    if (isLow) return 'Low';
    return 'Normal';
  };

  const handleSave = () => {
    const newHeight = parseFloat(heightInput);
    if (isNaN(newHeight) || newHeight < 100 || newHeight > 2000) {
      toast({ title: "Invalid height", description: "Tank height must be between 100mm and 2000mm.", variant: "destructive" });
      return;
    }
    const newCapacity = parseFloat(maxCapacityInput);
    if (isNaN(newCapacity) || newCapacity <= 0) {
      toast({ title: "Invalid capacity", description: "Please enter a valid max capacity in litres.", variant: "destructive" });
      return;
    }
    onTankConfigChange?.(newHeight, newCapacity);
    const tankLabel = sensorName || sensorId;
    logActivity({ device: deviceName, category: 'config', action: `Tank config updated${tankLabel ? ` (${tankLabel})` : ''}: height ${newHeight}mm, max capacity ${newCapacity}L`, detail: { height: newHeight, maxCapacity: newCapacity, sensorId, sensorName } });
    toast({ title: "Tank settings updated", description: `Height: ${newHeight}mm · Max: ${newCapacity} L` });
    setIsDialogOpen(false);
  };

  const handleDialogOpenChange = (open: boolean) => {
    setIsDialogOpen(open);
    if (open) {
      setHeightInput(tankHeightMm.toString());
      setMaxCapacityInput(maxCapacityLitres > 0 ? maxCapacityLitres.toString() : '');
    }
  };

  if (loading) {
    return (
      <Card className="shadow border border-gray-300 bg-card backdrop-blur-sm rounded-2xl overflow-hidden">
        <CardHeader className="pb-6 bg-muted/50">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
                <Waves className="h-6 w-6 text-primary" />
              </div>
              <div>
                <span className="text-lg font-semibold text-foreground">Water Level</span>
                {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
              </div>
            </CardTitle>
            <div className="flex items-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-12">
          <div className="text-center">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">Loading water level data from sensors...</p>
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
              <div className="p-3 bg-destructive/10 rounded-xl border border-destructive/20 shadow-lg">
                <AlertTriangle className="h-6 w-6 text-destructive" />
              </div>
              <div>
                <span className="text-lg font-semibold text-foreground">Water Level</span>
                {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
              </div>
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-12">
          <div className="text-center">
            <AlertTriangle className="h-8 w-8 text-destructive mx-auto mb-4" />
            <p className="text-destructive mb-4">Failed to load water level data</p>
            <Button onClick={refetch} variant="outline" className="border-destructive/20 text-destructive hover:bg-destructive/10">
              Retry
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Dialog open={isDialogOpen} onOpenChange={handleDialogOpenChange}>
      <Card className={`shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm
        transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1
        ${isLow || isCritical ? 'ring-2 ring-destructive/50' : ''}
        rounded-2xl overflow-hidden relative group h-full flex flex-col`}>
        <div className="absolute inset-0 bg-muted/20"></div>

        <CardHeader className="pb-6 bg-muted/50 relative z-10">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <DialogTrigger asChild>
                <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
                  <Waves className="h-6 w-6 text-primary" />
                </div>
              </DialogTrigger>
              <div>
                <span className="text-xl font-bold text-foreground tracking-tight">Water Level</span>
                {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
              </div>
            </CardTitle>
            <Badge
              variant={getStatusColor() === 'success' ? 'default' : getStatusColor() === 'warning' ? 'default' : 'destructive'}
              className={`
                ${getStatusColor() === 'success' ? 'bg-primary text-primary-foreground' : ''}
                ${getStatusColor() === 'warning' ? 'bg-warning text-foreground' : ''}
                ${getStatusColor() === 'destructive' ? 'bg-destructive text-destructive-foreground' : ''}
                font-semibold px-4 py-2 rounded-full text-sm border-0
              `}
            >
              {getStatusLabel()}
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="space-y-6 relative z-10 flex-1">
          <div className="flex items-baseline gap-3 mt-4 flex-wrap">
            <span className="text-3xl font-bold text-foreground">
              {currentVolume !== null ? `${Math.round(currentVolume).toLocaleString()} L` : '-- L'}
            </span>
            <span className="text-lg font-medium text-muted-foreground">
              {waterLevelMm !== null ? `(${level.toFixed(1)}%)` : '(--)'}
            </span>
          </div>

          {/* Tank + Chart side by side */}
          <div className="flex gap-5 h-48">

            {/* Chart — 3/4 width */}
            <div className="flex-1 h-full bg-white rounded-lg overflow-hidden">
              {historyLoading ? (
                <div className="h-full flex items-center justify-center">
                  <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
                </div>
              ) : (
                (() => {
                  const wlValues = chartData.map(d => d.value).filter((v): v is number => v !== null);
                  const wlMin = wlValues.length > 0 ? Math.min(...wlValues) : 0;
                  const wlMax = wlValues.length > 0 ? Math.max(...wlValues) : vol(tankHeightMm);
                  const range = Math.max(wlMax - wlMin, 1);
                  const pad = Math.max(0.1, range * 0.12);
                  const yMin = Math.max(0, wlMin - pad);
                  const yMax = wlMax + pad;
                  const yDomain: [number, number] = [yMin, yMax];
                  const interval = niceTickInterval(yMax - yMin);
                  const yTicks: number[] = [];
                  const firstTick = Math.ceil(yMin / interval) * interval;
                  for (let t = firstTick; t <= yMax + 1e-9; t = parseFloat((t + interval).toFixed(6))) yTicks.push(parseFloat(t.toFixed(6)));
                  return (
                    <ResponsiveContainer width="100%" height={192}>
                      <LineChart data={chartData} margin={{ top: 8, right: 12, left: 8, bottom: 4 }}>
                        <XAxis
                          dataKey="timestamp"
                          type="number"
                          domain={['dataMin', 'dataMax']}
                          ticks={chartData.filter(d => d.timeLabel).map(d => d.timestamp)}
                          axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                          tickLine={false}
                          tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                          tickFormatter={(v: number) => chartData.find(d => d.timestamp === v)?.timeLabel || ''}
                        />
                        <YAxis
                          domain={yDomain}
                          ticks={yTicks}
                          axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                          tickLine={false}
                          tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                          tickFormatter={(v: number) => v >= 1000 ? `${+(v / 1000).toFixed(1)}k` : v < 10 ? v.toFixed(1) : String(Math.round(v))}
                          width={45}
                        />
                        {(() => {
                          const todayStartMs = new Date().setHours(0, 0, 0, 0);
                          const firstTs = chartData[0]?.timestamp;
                          if (firstTs === undefined || firstTs >= todayStartMs) return null;
                          return (
                            <ReferenceArea x1={firstTs} x2={todayStartMs} fill="#000000" fillOpacity={0.06} stroke="none" />
                          );
                        })()}
                        <Tooltip
                          content={({ active, payload, label }) => {
                            if (active && payload && payload.length) {
                              const val = payload[0].value;
                              return (
                                <div style={{
                                  backgroundColor: 'white', border: '1px solid #e5e7eb',
                                  borderRadius: '10px', padding: '4px 10px',
                                  boxShadow: '0 4px 12px rgba(0,0,0,0.08)'
                                }}>
                                  <div style={{ color: '#63C9E5', fontWeight: '600', fontSize: '12px' }}>
                                    {Number(val).toFixed(1)} L
                                  </div>
                                  <div style={{ color: '#6b7280', fontSize: '11px', marginTop: '1px' }}>
                                    {label ? new Date(label).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''}
                                  </div>
                                </div>
                              );
                            }
                            return null;
                          }}
                        />
                        <Line
                          type="monotone"
                          dataKey="value"
                          stroke="#63C9E5"
                          strokeWidth={2.5}
                          dot={false}
                          activeDot={{ r: 4, fill: '#63C9E5', strokeWidth: 0 }}
                          connectNulls
                        />
                      </LineChart>
                    </ResponsiveContainer>
                  );
                })()
              )}
            </div>

            {/* Tank — ~22% width */}
            <div className="w-[22%] flex-shrink-0 bg-muted rounded-lg border-2 border-border relative overflow-hidden">
              <div
                className="absolute bottom-0 left-0 right-0 transition-all duration-1000 ease-out"
                style={{ height: `${level}%`, backgroundColor: '#63C9E5' }}
              />
              <div className="absolute inset-0 flex flex-col justify-between py-2 pointer-events-none">
                {[100, 75, 50, 25, 0].map((mark) => (
                  <div key={mark} className="flex items-center justify-between px-1">
                    <div className="w-2 h-px bg-foreground/40" />
                    <div className="w-2 h-px bg-foreground/40" />
                  </div>
                ))}
              </div>
              <div
                className="absolute left-0 right-0 h-px bg-destructive z-10"
                style={{ bottom: `${level}%` }}
              >
                <div className="absolute -right-1 w-2 h-2 bg-destructive rounded-full border border-background" />
              </div>
              {waterLevelMm !== null && (
                <div
                  className="absolute inset-x-0 flex justify-center pointer-events-none z-20"
                  style={{ bottom: `${Math.min(level + 2, 86)}%` }}
                >
                  <span className="text-[11px] font-semibold text-foreground/75 leading-tight">
                    {currentVolume !== null ? `${Math.round(currentVolume).toLocaleString()}L` : ''}
                  </span>
                </div>
              )}
            </div>

          </div>

          <div className="text-sm text-muted-foreground font-medium border-t border-gray-300 pt-4">
            <div className="flex justify-between">
              <span>Low: {lowThreshold}% {lowThresholdVolume !== null ? `(${lowThresholdVolume.toFixed(1)} L)` : ''}</span>
              <span>Critical: 10% {criticalVolume !== null ? `(${criticalVolume.toFixed(1)} L)` : ''}</span>
            </div>
          </div>
        </CardContent>

        {/* Tank Configuration Dialog */}
        <DialogContent className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
          <DialogHeader className="pb-4">
            <DialogTitle className="text-lg font-semibold text-foreground">Tank Configuration</DialogTitle>
            <DialogDescription className="text-sm font-medium text-muted-foreground mt-0.5">Set tank height and rated capacity</DialogDescription>
          </DialogHeader>

          <div className="space-y-5 py-2">

            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="tank-height" className="text-sm font-medium text-foreground">
                  Max Tank Height (mm)
                </Label>
                <Input
                  id="tank-height"
                  type="number"
                  step="10"
                  min="100"
                  max="2000"
                  value={heightInput}
                  onChange={(e) => setHeightInput(e.target.value)}
                  placeholder="320"
                  className="text-sm py-2.5 border-border focus:border-primary focus:ring-primary/20"
                />
                <p className="text-xs text-muted-foreground">Current: {tankHeightMm}mm</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="max-capacity" className="text-sm font-medium text-foreground">
                  Max Capacity (litres)
                </Label>
                <Input
                  id="max-capacity"
                  type="number"
                  step="0.1"
                  min="0.1"
                  value={maxCapacityInput}
                  onChange={(e) => setMaxCapacityInput(e.target.value)}
                  placeholder="e.g. 500"
                  className="text-sm py-2.5 border-border focus:border-primary focus:ring-primary/20"
                />
                <p className="text-xs text-muted-foreground">
                  {maxCapacityLitres > 0 && tankHeightMm > 0 ? `${(maxCapacityLitres / tankHeightMm).toFixed(3)} L/mm` : 'Not set'}
                </p>
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-sm font-medium text-foreground">Chart Range</Label>
              <Select value={chartRange} onValueChange={(v) => { const r = v as ChartRange; setChartRange(r); localStorage.setItem(STORAGE_KEYS.WL_CHART_RANGE, r); }}>
                <SelectTrigger className="border-border">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="6h">6 hours</SelectItem>
                  <SelectItem value="12h">12 hours</SelectItem>
                  <SelectItem value="24h">24 hours</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="flex gap-3">
              <Button
                variant="outline"
                onClick={() => setIsDialogOpen(false)}
                className="flex-1 border-slate-300"
              >
                Cancel
              </Button>
              <Button
                onClick={handleSave}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg hover:shadow-xl transition-all duration-200"
              >
                Save Changes
              </Button>
            </div>
          </div>
        </DialogContent>
      </Card>
    </Dialog>
  );
};

export default WaterLevelCard;
