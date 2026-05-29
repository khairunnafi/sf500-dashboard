import { LineChart, Line, XAxis, YAxis, ResponsiveContainer, Tooltip, ReferenceLine } from 'recharts';
import { renderMinMaxDots } from '@/lib/chart-utils';
import { Activity, AlertTriangle, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { logActivity } from '@/lib/supabase';
import { useState, useEffect } from 'react';
import { SensorDataHistory } from '@/hooks/useMQTTSensorData';
import { fetchECHistory, History24hData } from '@/lib/supabase';
import { STORAGE_KEYS } from '@/lib/storage-keys';

type ChartRange = '6h' | '12h' | '24h';

const RANGE_CONFIG: Record<ChartRange, { hours: number; slotMinutes: number }> = {
  '6h':  { hours: 6,  slotMinutes: 5  },
  '12h': { hours: 12, slotMinutes: 15 },
  '24h': { hours: 24, slotMinutes: 30 },
};

interface ECData {
  timestamp: number;
  timeLabel: string;
  value: number | null;
}

interface ECMonitorCardProps {
  unit?: 'mS/cm' | 'µS/cm';
  optimalRange?: { min: number; max: number };
  targetValue?: number;
  onAlarmAcknowledge?: () => void;
  onRangeUpdate?: (newRange: { min: number; max: number }) => void;
  onTargetUpdate?: (target: number) => void;
  sensorData?: SensorDataHistory[] | null;
  deviceName?: string | null;
  loading?: boolean;
  error?: string | null;
  isConnected?: boolean;
  sensorId?: string;
  sensorName?: string;
}

const ECMonitorCard = ({
  unit = 'mS/cm',
  optimalRange = { min: 1.2, max: 2.0 },
  targetValue = 1.6,
  onAlarmAcknowledge,
  onRangeUpdate,
  onTargetUpdate,
  sensorData,
  deviceName,
  loading = false,
  error = null,
  isConnected = false,
  sensorId = 'ec_03',
  sensorName,
}: ECMonitorCardProps) => {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [minValue, setMinValue] = useState(optimalRange.min.toString());
  const [maxValue, setMaxValue] = useState(optimalRange.max.toString());
  const [targetValueState, setTargetValueState] = useState(targetValue.toString());
  const [currentTarget, setCurrentTarget] = useState(targetValue);
  const [historyData, setHistoryData] = useState<History24hData[] | null>(null);
  const [chartRange, setChartRange] = useState<ChartRange>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.EC_CHART_RANGE);
    return (saved === '6h' || saved === '12h' || saved === '24h') ? saved : '6h';
  });

  // Update local state when targetValue prop changes (e.g., device change or refresh)
  useEffect(() => {
    setCurrentTarget(targetValue);
    setTargetValueState(targetValue.toString());
  }, [targetValue]);
  const { toast } = useToast();
  
  // Fetch EC history from history_24h table
  useEffect(() => {
    if (!deviceName) {
      setHistoryData(null);
      return;
    }

    setHistoryData(null); // clear stale chart data immediately on device/range change

    const { hours } = RANGE_CONFIG[chartRange];

    const loadHistory = async () => {
      try {
        const result = await fetchECHistory(deviceName, sensorId, hours);
        if (result.success && result.data) {
          setHistoryData(result.data);
        } else {
          console.error('Failed to fetch EC history:', result.error);
          setHistoryData(null);
        }
      } catch (err) {
        console.error('Error loading EC history:', err);
        setHistoryData(null);
      }
    };

    loadHistory();
    const interval = setInterval(loadHistory, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [deviceName, chartRange]);

  // Refetch function for error state
  const refetch = () => {
    if (deviceName) {
      const { hours } = RANGE_CONFIG[chartRange];
      fetchECHistory(deviceName, sensorId, hours).then(result => {
        if (result.success && result.data) {
          setHistoryData(result.data);
        }
      });
    }
  };
  
  // Process data for chart - use history_24h data if available, otherwise fallback to sensorData
  const chartData: ECData[] = (() => {
    const { hours: totalHours, slotMinutes: intervalMinutes } = RANGE_CONFIG[chartRange];
    const intervalsPerHour = 60 / intervalMinutes;
    const totalSlots = totalHours * intervalsPerHour;

    // Use history data if available, otherwise use sensorData
    const dataSource = historyData || (sensorData ? sensorData.map(item => ({
      device: '',
      sensor_id: 'ec_03',
      value: item.ec_val / 1000, // Convert from µS/cm to mS/cm
      linechart: null,
      local_ts: item.updated_at
    })) : []);

    const slotDurationMs = intervalMinutes * 60 * 1000;
    const slotMap = new Map<number, { value: number; diff: number }>();

    dataSource.forEach((item) => {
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

    const points: ECData[] = [];
    for (let i = 0; i <= totalSlots; i++) {
      const slotMs = startMs + i * slotDurationMs;
      const slotTime = new Date(slotMs);
      const entry = slotMap.get(slotMs);
      points.push({
        timestamp: slotMs,
        timeLabel: slotTime.getMinutes() === 0
          ? slotTime.toLocaleTimeString('en-US', { hour: 'numeric' })
          : '',
        value: entry ? Number(entry.value.toFixed(2)) : null,
      });
    }

    return points;
  })();
  
  // Get current EC value (latest reading) - convert from µS/cm to mS/cm
  const currentEC = sensorData && sensorData.length > 0 ? sensorData[0].ec_val / 1000 : 0;
  

  const getStatus = () => {
    if (currentEC < optimalRange.min) return { status: 'low', color: 'destructive', label: 'Low', isAlarm: true };
    if (currentEC > optimalRange.max) return { status: 'high', color: 'destructive', label: 'High', isAlarm: true };
    return { status: 'normal', color: 'success', label: 'Normal', isAlarm: false };
  };

  const status = getStatus();

  // Threshold dialog functions
  const handleSave = () => {
    const newMin = parseFloat(minValue);
    const newMax = parseFloat(maxValue);
    const newTarget = parseFloat(targetValueState);
    
    if (isNaN(newMin) || isNaN(newMax) || isNaN(newTarget)) {
      toast({
        title: "Invalid input",
        description: "Please enter valid numbers for all fields.",
        variant: "destructive",
      });
      return;
    }

    if (newMin >= newMax) {
      toast({
        title: "Invalid range",
        description: "Minimum threshold must be less than maximum threshold.",
        variant: "destructive",
      });
      return;
    }

    if (newTarget < newMin || newTarget > newMax) {
      toast({
        title: "Invalid target",
        description: "Target value must be between minimum and maximum.",
        variant: "destructive",
      });
      return;
    }

    if (newMin < 0.5 || newMax > 4.0 || newTarget < 0.5 || newTarget > 4.0) {
      toast({
        title: "Out of safe range",
        description: "All values must be between 0.5 and 4.0 mS/cm for safety.",
        variant: "destructive",
      });
      return;
    }

    const rangeChanged = Math.abs(newMin - optimalRange.min) > 0.0001 || Math.abs(newMax - optimalRange.max) > 0.0001;
    const targetChanged = Math.abs(newTarget - currentTarget) > 0.0001;

    if (rangeChanged) {
      onRangeUpdate?.({ min: newMin, max: newMax });
      logActivity({ device: deviceName, category: 'config', action: `EC range updated to ${newMin.toFixed(1)}–${newMax.toFixed(1)} ${unit}`, detail: { min: newMin, max: newMax } });
    }

    if (targetChanged) {
      onTargetUpdate?.(newTarget);
      setCurrentTarget(newTarget);
      logActivity({ device: deviceName, category: 'config', action: `EC target updated to ${newTarget.toFixed(1)} ${unit}`, detail: { target: newTarget } });
    }

    if (!rangeChanged && !targetChanged) {
      toast({
        title: "No changes detected",
        description: "Update a value before saving.",
      });
      return;
    }
    
    setIsDialogOpen(false);
    const summaryParts: string[] = [];
    if (rangeChanged) {
      summaryParts.push(`EC range: ${newMin.toFixed(1)} - ${newMax.toFixed(1)} ${unit}`);
    }
    if (targetChanged) {
      summaryParts.push(`Target: ${newTarget.toFixed(1)} ${unit}`);
    }
    toast({
      title: "Settings updated",
      description: summaryParts.join(" • "),
    });
  };


  const handleDialogOpenChange = (open: boolean) => {
    setIsDialogOpen(open);
    if (open) {
      // Reset inputs when opening
      setMinValue(optimalRange.min.toString());
      setMaxValue(optimalRange.max.toString());
      setTargetValueState(currentTarget.toString());
    }
  };

  // Show loading state
  if (loading) {
    return (
      <Card className="shadow border border-gray-300 bg-card backdrop-blur-sm rounded-2xl overflow-hidden">
        <CardHeader className="pb-6 bg-muted/50">
          <div className="flex items-center justify-between">
             <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
               <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
                 <Activity className="h-6 w-6 text-primary" />
              </div>
              <div>
                <span className="text-xl font-bold text-foreground tracking-tight">EC Level</span>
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
            <p className="text-muted-foreground">Loading EC data from sensors...</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Show error state
  if (error) {
    return (
      <Card className="shadow border border-destructive/20 bg-card backdrop-blur-sm rounded-2xl overflow-hidden">
        <CardHeader className="pb-6 bg-destructive/5 border-b border-destructive/20">
          <div className="flex items-center justify-between">
             <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
               <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
                 <Activity className="h-6 w-6 text-primary" />
              </div>
              <div>
                <span className="text-xl font-bold text-foreground tracking-tight">EC Level</span>
                {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
              </div>
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-12">
          <div className="text-center">
            <AlertTriangle className="h-8 w-8 text-destructive mx-auto mb-4" />
            <p className="text-destructive mb-4">Failed to load EC data</p>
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
        <Card className={`
        shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm 
          transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1
        ${status.isAlarm ? 'ring-2 ring-destructive/50' : ''}
        rounded-2xl overflow-hidden relative group h-full flex flex-col
        `}>
      {/* Background overlay */}
      <div className="absolute inset-0 bg-muted/20"></div>
      
       <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
           <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
             <DialogTrigger asChild>
               <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
                 <Activity className="h-6 w-6 text-primary" />
            </div>
             </DialogTrigger>
             <div>
               <span className="text-xl font-bold text-foreground tracking-tight">EC Level</span>
               {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
             </div>
          </CardTitle>
          <Badge 
            variant={status.color === 'success' ? 'default' : 'destructive'}
            className={`
              ${status.color === 'success' ? 'bg-primary text-primary-foreground' : ''}
              ${status.color === 'destructive' ? 'bg-destructive text-destructive-foreground' : ''}
              font-semibold px-4 py-2 rounded-full text-sm border-0
            `}
          >
            {status.label}
          </Badge>
        </div>
      </CardHeader>
      
      <CardContent className="space-y-6 relative z-10 flex-1">
        <div className="flex items-baseline gap-3 mt-4">
          <span className="text-3xl font-bold text-foreground const">
            {currentEC.toFixed(2)}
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
                  const allVals = [...dataVals, optimalRange.min, optimalRange.max];
                  const lo = Math.min(...allVals);
                  const hi = Math.max(...allVals);
                  const pad = Math.max(0.1, (hi - lo) * 0.12);
                  return [Math.max(0, lo - pad), hi + pad] as [number, number];
                })()}
                axisLine={{ stroke: 'hsl(var(--border))', strokeWidth: 1 }}
                tickLine={false}
                tick={{ fontSize: 11, fill: 'hsl(var(--muted-foreground))' }}
                tickFormatter={(value) => value.toFixed(1)}
                ticks={(() => {
                  const dataVals = chartData.map(d => d.value).filter((v): v is number => v !== null && v !== undefined);
                  const allVals = [...dataVals, optimalRange.min, optimalRange.max];
                  const lo = Math.min(...allVals);
                  const hi = Math.max(...allVals);
                  const pad = Math.max(0.1, (hi - lo) * 0.12);
                  const yMin = Math.max(0, lo - pad);
                  const yMax = hi + pad;
                  const range = yMax - yMin;
                  const candidates = [0.1, 0.2, 0.5, 1, 2, 5];
                  const interval = candidates.find(c => c >= range / 5) ?? 5;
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
                  boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)'
                }}
                content={({ active, payload, label }) => {
                  if (active && payload && payload.length) {
                    const value = typeof payload[0].value === 'number' 
                      ? payload[0].value 
                      : parseFloat(payload[0].value as string) || 0;
                    const formattedTime = label
                      ? new Date(label).toLocaleTimeString('en-US', {
                          hour: 'numeric',
                          minute: '2-digit'
                        })
                      : '';
                    return (
                      <div style={{ 
                        backgroundColor: 'white',
                        border: '1px solid #e5e7eb',
                        borderRadius: '12px',
                        padding: '4px 10px',
                        boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)'
                      }}>
                        <div style={{ color: '#10B981', fontWeight: '600', fontSize: '12px' }}>
                          EC: {value.toFixed(2)}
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
              <ReferenceLine 
                y={currentTarget} 
                stroke="#ef4444" 
                strokeWidth={1}
                strokeDasharray="3 3"
              />
              <Line 
                type="monotone" 
                dataKey="value" 
                stroke="hsl(var(--primary))"
                strokeWidth={3}
                dot={false}
                activeDot={{ r: 5, fill: 'hsl(var(--primary))', stroke: 'hsl(var(--primary))', strokeWidth: 2 }}
                connectNulls
              />
              {/* Subtle pulsing dot at the end */}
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
              <Line
                key="minmax-dots"
                type="monotone"
                dataKey="value"
                stroke="transparent"
                strokeWidth={0}
                dot={(props: any) => renderMinMaxDots(
                  props,
                  chartData,
                  (v) => v.toFixed(2),
                  'hsl(var(--primary))',
                  { top: 10, right: 30, bottom: 5, left: 5 },
                  45,
                )}
                activeDot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>

        <div className="text-sm text-muted-foreground font-medium border-t border-gray-300 pt-4">
          <div className="flex justify-between">
            <span>Optimal range: {optimalRange.min} - {optimalRange.max} {unit}</span>
            <span>Target: {currentTarget.toFixed(1)} {unit}</span>
          </div>
        </div>
      </CardContent>
    </Card>

      {/* Threshold Configuration Dialog */}
      <DialogContent className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
        <DialogHeader className="pb-6">
          <DialogTitle className="flex flex-col text-xl font-bold text-foreground">
            <span className="text-lg font-semibold text-foreground">EC Threshold Settings</span>
            <span className="text-sm font-medium text-muted-foreground mt-0.5">Configure monitoring parameters</span>
          </DialogTitle>
        </DialogHeader>
        
        <div className="space-y-6 py-4">
          <div className="space-y-3">
            <Label htmlFor="target-value" className="text-sm font-medium text-foreground">
              EC Target ({unit})
            </Label>
            <Input
              id="target-value"
              type="number"
              step="0.1"
              min="0.5"
              max="4.0"
              value={targetValueState}
              onChange={(e) => setTargetValueState(e.target.value)}
              placeholder="1.6"
              className="text-sm py-2.5 border-border focus:border-primary focus:ring-primary/20"
            />
          </div>
          
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-3">
              <Label htmlFor="min-threshold" className="text-sm font-medium text-foreground">
                Minimum ({unit})
              </Label>
              <Input
                id="min-threshold"
                type="number"
                step="0.1"
                min="0.5"
                max="3.9"
                value={minValue}
                onChange={(e) => setMinValue(e.target.value)}
                placeholder="1.2"
                className="text-sm py-2.5 border-border focus:border-primary focus:ring-primary/20"
              />
            </div>
            
            <div className="space-y-3">
              <Label htmlFor="max-threshold" className="text-sm font-medium text-foreground">
                Maximum ({unit})
              </Label>
              <Input
                id="max-threshold"
                type="number"
                step="0.1"
                min="0.6"
                max="4.0"
                value={maxValue}
                onChange={(e) => setMaxValue(e.target.value)}
                placeholder="2.0"
                className="text-sm py-2.5 border-border focus:border-primary focus:ring-primary/20"
              />
            </div>
          </div>
          
          <div className="space-y-3">
            <Label className="text-sm font-medium text-foreground">Chart Range</Label>
            <Select value={chartRange} onValueChange={(v) => { const r = v as ChartRange; setChartRange(r); localStorage.setItem(STORAGE_KEYS.EC_CHART_RANGE, r); }}>
              <SelectTrigger className="border-border"><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="6h">6 hours</SelectItem>
                <SelectItem value="12h">12 hours</SelectItem>
                <SelectItem value="24h">24 hours</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="p-4 bg-muted rounded-xl border border-border">
            <h4 className="text-sm font-semibold text-foreground mb-2">Current Status</h4>
            <div className="grid grid-cols-1 gap-1.5">
              <div className="flex justify-between">
                <span className="text-xs text-muted-foreground">EC Target:</span>
                <span className="text-xs font-semibold text-foreground">{currentTarget} {unit}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-xs text-muted-foreground">Current Range:</span>
                <span className="text-xs font-semibold text-foreground">{optimalRange.min} - {optimalRange.max} {unit}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-xs text-muted-foreground">Safe Range:</span>
                <span className="text-xs font-semibold text-foreground">0.5 - 4.0 {unit}</span>
              </div>
            </div>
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
    </Dialog>
  );
};

export default ECMonitorCard;