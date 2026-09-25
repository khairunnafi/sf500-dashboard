import { Wind as WindIcon, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useState, useEffect, useMemo } from 'react';
import { SensorDataHistory } from '@/hooks/useMQTTSensorData';
import { fetchWindRoseData, sensorNumericId, WindRoseSample } from '@/lib/supabase';
import { STORAGE_KEYS } from '@/lib/storage-keys';

const COMPASS_SECTORS = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
const SECTOR_WIDTH_DEG = 45;

type WindRange = '1h' | '24h';
const RANGE_HOURS: Record<WindRange, number> = { '1h': 1, '24h': 24 };
const RANGES: WindRange[] = ['1h', '24h'];

// Speed bins matching the reference design — flag for adjustment once real
// farm wind-speed data is available (may be too fine-grained for outdoor use).
const SPEED_BINS = [
  { max: 0.4, label: '0.0–0.4', color: '#1e1b4b' },
  { max: 0.8, label: '0.4–0.8', color: '#4c1d95' },
  { max: 1.2, label: '0.8–1.2', color: '#0e7490' },
  { max: 1.6, label: '1.2–1.6', color: '#0d9488' },
  { max: 2.0, label: '1.6–2.0', color: '#86efac' },
  { max: Infinity, label: '>2.0', color: '#fde047' },
];

function sectorIndex(dirDeg: number): number {
  // Sector i is centered on i*45°, spanning [i*45-22.5, i*45+22.5)
  const normalized = ((dirDeg % 360) + 360) % 360;
  return Math.floor((normalized + SECTOR_WIDTH_DEG / 2) / SECTOR_WIDTH_DEG) % 8;
}

function speedBinIndex(speed: number): number {
  return SPEED_BINS.findIndex(b => speed < b.max);
}

// Standard SVG donut-slice path: outer arc, line to inner arc, inner arc back, close.
function sectorPath(cx: number, cy: number, innerR: number, outerR: number, startDeg: number, endDeg: number): string {
  const toRad = (deg: number) => ((deg - 90) * Math.PI) / 180; // 0deg = north = up
  const p = (r: number, deg: number) => [cx + r * Math.cos(toRad(deg)), cy + r * Math.sin(toRad(deg))];
  const [x1, y1] = p(outerR, startDeg);
  const [x2, y2] = p(outerR, endDeg);
  const [x3, y3] = p(innerR, endDeg);
  const [x4, y4] = p(innerR, startDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x1} ${y1} A ${outerR} ${outerR} 0 ${largeArc} 1 ${x2} ${y2} L ${x3} ${y3} A ${innerR} ${innerR} 0 ${largeArc} 0 ${x4} ${y4} Z`;
}

interface WindRoseCardProps {
  deviceName?: string | null;
  sensorData?: SensorDataHistory[] | null;
  sensorId?: string;
  sensorName?: string;
}

const WindRoseCard = ({ deviceName, sensorData, sensorId, sensorName }: WindRoseCardProps) => {
  const numericId = sensorId ? sensorNumericId(sensorId) : '35';
  const wsSensorId = `ws_${numericId}`;
  const wdSensorId = `wd_${numericId}`;

  const [samples, setSamples] = useState<WindRoseSample[]>([]);
  const [isFetching, setIsFetching] = useState(false);
  const [range, setRange] = useState<WindRange>(() => {
    const saved = localStorage.getItem(STORAGE_KEYS.WIND_ROSE_RANGE);
    return saved === '1h' || saved === '24h' ? saved : '24h';
  });

  useEffect(() => {
    if (!deviceName) { setSamples([]); return; }

    const load = async () => {
      setIsFetching(true);
      const result = await fetchWindRoseData(deviceName, wsSensorId, wdSensorId, RANGE_HOURS[range]);
      setIsFetching(false);
      if (result.success && result.data) setSamples(result.data);
      else setSamples([]);
    };

    load();
    const interval = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, [deviceName, wsSensorId, wdSensorId, range]);

  const handleRangeChange = (r: WindRange) => {
    setRange(r);
    localStorage.setItem(STORAGE_KEYS.WIND_ROSE_RANGE, r);
  };
  const selectedRangeIndex = RANGES.indexOf(range);

  // counts[sector][bin]
  const counts = useMemo(() => {
    const grid = Array.from({ length: 8 }, () => Array(SPEED_BINS.length).fill(0));
    for (const s of samples) {
      // Calm readings (0 m/s) report direction as 0deg/North by sensor
      // convention, not a real measured direction — counting them would
      // skew every window's baseline toward North on still days.
      if (s.speed === 0) continue;
      const si = sectorIndex(s.dir);
      const bi = speedBinIndex(s.speed);
      if (bi >= 0) grid[si][bi]++;
    }
    return grid;
  }, [samples]);

  const maxSectorTotal = Math.max(1, ...counts.map(bins => bins.reduce((a, b) => a + b, 0)));

  const size = 180;
  const cx = size / 2;
  const cy = size / 2;
  const maxRadius = 68;
  const gapDeg = 3;

  const latest = sensorData && sensorData.length > 0 ? sensorData[0] : null;
  const liveWs = latest?.met_ws;
  const liveWd = latest?.met_wd;

  return (
    <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group h-full flex flex-col">
      <div className="absolute inset-0 bg-muted/20" />

      <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
              <WindIcon className="h-6 w-6 text-primary" />
            </div>
            <div>
              <span className="text-xl font-bold text-foreground tracking-tight">Wind</span>
              {sensorName && <p className="text-xs text-muted-foreground mt-0.5 font-normal">{sensorName}</p>}
            </div>
          </CardTitle>
          <div className="flex items-center gap-3">
            {isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            <div className="relative grid grid-cols-2 bg-white border border-gray-200 rounded-full overflow-hidden">
              <div
                className="absolute inset-y-0.5 left-0 rounded-full bg-primary shadow-sm"
                style={{
                  width: 'calc(100% / 2)',
                  transform: `translateX(calc(${selectedRangeIndex} * 100%))`,
                  transition: 'transform 0.4s cubic-bezier(0.175, 0.885, 0.32, 1.275)',
                }}
              />
              {RANGES.map((r) => (
                <button
                  key={r}
                  onClick={() => handleRangeChange(r)}
                  className={`relative z-10 px-3 py-1.5 text-xs text-center transition-colors duration-300 ${
                    range === r ? 'text-primary-foreground font-bold' : 'text-muted-foreground font-medium'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-4 relative z-10 flex-1">
        <div className="flex items-baseline gap-3 mt-4">
          <span className="text-3xl font-bold text-foreground">{liveWs != null ? liveWs.toFixed(1) : '—'}</span>
          <span className="text-lg font-medium text-muted-foreground">m/s{liveWd != null ? ` · ${Math.round(liveWd)}°` : ''}</span>
        </div>

        <div className="h-48 w-full flex items-center justify-center gap-10">
          <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
            {COMPASS_SECTORS.map((_, sectorI) => {
              const startDeg = sectorI * SECTOR_WIDTH_DEG - SECTOR_WIDTH_DEG / 2 + gapDeg / 2;
              const endDeg = sectorI * SECTOR_WIDTH_DEG + SECTOR_WIDTH_DEG / 2 - gapDeg / 2;
              let innerR = 0;
              const paths: JSX.Element[] = [];
              SPEED_BINS.forEach((bin, binI) => {
                const c = counts[sectorI][binI];
                if (c === 0) return;
                const radius = (c / maxSectorTotal) * maxRadius;
                const outerR = innerR + radius;
                paths.push(
                  <path key={binI} d={sectorPath(cx, cy, innerR, outerR, startDeg, endDeg)} fill={bin.color} />
                );
                innerR = outerR;
              });
              return <g key={sectorI}>{paths}</g>;
            })}
            {[0.25, 0.5, 0.75, 1].map((frac) => (
              <circle key={frac} cx={cx} cy={cy} r={maxRadius * frac} fill="none" stroke="hsl(var(--border))" strokeDasharray="2 2" />
            ))}
            {COMPASS_SECTORS.map((label, i) => {
              const deg = i * SECTOR_WIDTH_DEG;
              const rad = ((deg - 90) * Math.PI) / 180;
              const x = cx + (maxRadius + 12) * Math.cos(rad);
              const y = cy + (maxRadius + 12) * Math.sin(rad);
              return (
                <text key={label} x={x} y={y} textAnchor="middle" dominantBaseline="middle" fontSize={10} fill="hsl(var(--muted-foreground))">
                  {label}
                </text>
              );
            })}
          </svg>

          <div className="flex flex-col gap-1.5 text-xs text-muted-foreground">
            <span className="font-medium text-foreground mb-1">Wind Speed (m/s)</span>
            {SPEED_BINS.map((bin) => (
              <div key={bin.label} className="flex items-center gap-2">
                <span className="w-3 h-3 rounded-sm shrink-0" style={{ backgroundColor: bin.color }} />
                <span>{bin.label}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="text-sm text-muted-foreground font-medium border-t border-gray-300 pt-4">
          <div className="flex justify-end">
            <span>Range: {range}</span>
          </div>
        </div>
      </CardContent>
    </Card>
  );
};

export default WindRoseCard;
