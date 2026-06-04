import React, { useState, useMemo } from 'react';
// @ts-expect-error — no type declarations for react-simple-maps
import { ComposableMap, Geographies, Geography, Marker, ZoomableGroup } from 'react-simple-maps';
// @ts-expect-error — d3-geo types not declared in this project
import { geoCentroid } from 'd3-geo';
import { MapPin, X } from 'lucide-react';

const GEO_URL = `${import.meta.env.BASE_URL}malaysia-states.geojson`;

interface DeviceInfo {
  device: string;
  location: string | null;
  site_name: string | null;
  isOnline: boolean;
}

interface StateInfo {
  display: string;
}

const STATE_INFO: Record<string, StateInfo> = {
  johor:               { display: 'Johor'             },
  kedah:               { display: 'Kedah'             },
  kelantan:            { display: 'Kelantan'          },
  melaka:              { display: 'Melaka'            },
  'negeri sembilan':   { display: 'Negeri Sembilan'   },
  pahang:              { display: 'Pahang'            },
  perak:               { display: 'Perak'             },
  perlis:              { display: 'Perlis'            },
  'pulau pinang':      { display: 'Pulau Pinang'      },
  sabah:               { display: 'Sabah'             },
  sarawak:             { display: 'Sarawak'           },
  selangor:            { display: 'Selangor'          },
  terengganu:          { display: 'Terengganu'        },
  'w.p. kuala lumpur': { display: 'W.P. Kuala Lumpur' },
  'w.p. labuan':       { display: 'W.P. Labuan'       },
  'w.p. putrajaya':    { display: 'W.P. Putrajaya'    },
};

const EAST_MALAYSIA = new Set(['sabah', 'sarawak', 'w.p. labuan']);

// Emerald choropleth: 0 = white, increasing intensity for more devices
const FILLS = ['#ffffff', '#bbf7d0', '#86efac', '#4ade80', '#16a34a'];
function countToFill(n: number): string {
  if (n <= 0) return FILLS[0];
  if (n === 1) return FILLS[1];
  if (n === 2) return FILLS[2];
  if (n <= 4) return FILLS[3];
  return FILLS[4];
}

function normalizeStateName(raw: string): string {
  const lower = raw.toLowerCase().trim();
  const aliases: Record<string, string> = {
    penang:                              'pulau pinang',
    'p. pinang':                         'pulau pinang',
    'kuala lumpur':                      'w.p. kuala lumpur',
    'wilayah persekutuan kuala lumpur':  'w.p. kuala lumpur',
    'federal territory of kuala lumpur': 'w.p. kuala lumpur',
    kl:                                  'w.p. kuala lumpur',
    putrajaya:                           'w.p. putrajaya',
    'wilayah persekutuan putrajaya':     'w.p. putrajaya',
    labuan:                              'w.p. labuan',
    'wilayah persekutuan labuan':        'w.p. labuan',
    malacca:                             'melaka',
    'n. sembilan':                       'negeri sembilan',
  };
  return aliases[lower] ?? lower;
}

function extractDeviceState(location: string | null): string | null {
  if (!location) return null;
  const parts = location.split(',').map((p) => p.trim());
  if (parts.length < 2) return null;
  return normalizeStateName(parts[1]);
}

function getGeoStateName(geo: any): string {
  const p = geo.properties ?? {};
  const raw: string = p.name ?? p.NAME_1 ?? p.state ?? p.Name ?? p.STATE ?? '';
  return normalizeStateName(raw);
}

// Projection configs — scales chosen so no land mass clips at panel edges
const PEN_DEFAULT: [number, number]  = [102, 4];
const EAST_DEFAULT: [number, number] = [114.5, 3.7];

const LEGEND_ITEMS = [
  { label: '0',   fill: FILLS[0], border: true },
  { label: '1',   fill: FILLS[1], border: false },
  { label: '2',   fill: FILLS[2], border: false },
  { label: '3–4', fill: FILLS[3], border: false },
  { label: '5+',  fill: FILLS[4], border: false },
];

const MalaysiaDeviceMap: React.FC<{ devices: DeviceInfo[] }> = ({ devices }) => {
  const [penCenter,  setPenCenter]  = useState<[number, number]>(PEN_DEFAULT);
  const [eastCenter, setEastCenter] = useState<[number, number]>(EAST_DEFAULT);
  const [selectedState, setSelectedState] = useState<string | null>(null);
  const [hoveredState,  setHoveredState]  = useState<string | null>(null);

  const stateDevicesMap = useMemo(() => {
    const map = new Map<string, DeviceInfo[]>();
    for (const d of devices) {
      const state = extractDeviceState(d.location);
      if (state && STATE_INFO[state]) {
        if (!map.has(state)) map.set(state, []);
        map.get(state)!.push(d);
      }
    }
    return map;
  }, [devices]);

  const handleClick = (geo: any) => {
    const state = getGeoStateName(geo);
    if (!STATE_INFO[state]) return;
    setSelectedState((prev) => (prev === state ? null : state));
  };

  const selectedDevices = selectedState ? (stateDevicesMap.get(selectedState) ?? []) : [];

  // Shared geography renderer — filtered per panel
  const renderGeos = ({ geographies }: { geographies: any[] }, filterFn: (s: string) => boolean) => {
    const visible = geographies.filter((geo) => filterFn(getGeoStateName(geo)));
    return (
      <>
        {visible.map((geo) => {
          const state = getGeoStateName(geo);
          const count = stateDevicesMap.get(state)?.length ?? 0;
          return (
            <Geography
              key={geo.rsmKey}
              geography={geo}
              fill={
                selectedState === state ? '#6ee7b7'
                : hoveredState === state ? '#d1fae5'
                : countToFill(count)
              }
              stroke="#9ca3af"
              strokeWidth={0.5}
              style={{
                default: { outline: 'none' },
                hover:   { outline: 'none', cursor: 'pointer' },
                pressed: { outline: 'none' },
              }}
              onMouseEnter={() => setHoveredState(state)}
              onMouseLeave={() => setHoveredState(null)}
              onClick={() => handleClick(geo)}
            />
          );
        })}
        {visible.map((geo) => {
          const state = getGeoStateName(geo);
          const info  = STATE_INFO[state];
          if (!info) return null;
          const centroid = geoCentroid(geo) as [number, number];
          return (
            <Marker key={`lbl-${geo.rsmKey}`} coordinates={centroid}>
              <text
                textAnchor="middle"
                dy="0.35em"
                fontSize={5}
                fill="#374151"
                style={{ pointerEvents: 'none', userSelect: 'none' }}
              >
                {info.display}
              </text>
            </Marker>
          );
        })}
      </>
    );
  };

  return (
    <div className="rounded-xl border border-border overflow-hidden bg-card">
      {/* Header */}
      <div className="flex items-center justify-between px-4 py-3 border-b border-border">
        <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
          <MapPin className="h-4 w-4 text-muted-foreground" />
          Device Locations
        </h3>
        {selectedState && (
          <button
            type="button"
            onClick={() => setSelectedState(null)}
            className="flex items-center gap-1 text-xs text-muted-foreground bg-muted rounded-full px-2.5 py-1 hover:text-foreground transition-colors"
          >
            {STATE_INFO[selectedState]?.display}
            <X className="h-3 w-3 ml-0.5" />
          </button>
        )}
      </div>

      {/* Two-panel map: Peninsula | East Malaysia */}
      <div className="flex bg-slate-50/60">
        {/* Peninsula Malaysia — scale 3200, visible ~98.9–105.1°E, 0.4–7.6°N */}
        <div style={{ width: '43.75%' }} className="border-r border-border/30">
          <ComposableMap
            projection="geoMercator"
            projectionConfig={{ center: [102, 4], scale: 3200 }}
            width={350}
            height={400}
            style={{ width: '100%', height: 'auto', display: 'block' }}
          >
            <ZoomableGroup
              minZoom={1}
              maxZoom={1}
              center={penCenter}
              onMoveEnd={({ coordinates }: { zoom: number; coordinates: [number, number] }) =>
                setPenCenter(coordinates)
              }
            >
              <Geographies geography={GEO_URL}>
                {(bag: { geographies: any[] }) => renderGeos(bag, (s) => !EAST_MALAYSIA.has(s))}
              </Geographies>
            </ZoomableGroup>
          </ComposableMap>
        </div>

        {/* East Malaysia — scale 2400, visible ~109.1–119.9°E, −1.1–8.5°N */}
        <div style={{ width: '56.25%' }}>
          <ComposableMap
            projection="geoMercator"
            projectionConfig={{ center: [114.5, 3.7], scale: 2400 }}
            width={450}
            height={400}
            style={{ width: '100%', height: 'auto', display: 'block' }}
          >
            <ZoomableGroup
              minZoom={1}
              maxZoom={1}
              center={eastCenter}
              onMoveEnd={({ coordinates }: { zoom: number; coordinates: [number, number] }) =>
                setEastCenter(coordinates)
              }
            >
              <Geographies geography={GEO_URL}>
                {(bag: { geographies: any[] }) => renderGeos(bag, (s) => EAST_MALAYSIA.has(s))}
              </Geographies>
            </ZoomableGroup>
          </ComposableMap>
        </div>
      </div>

      {/* Legend */}
      <div className="px-4 py-2.5 border-t border-border flex items-center gap-4">
        <span className="text-xs font-medium text-muted-foreground">Devices:</span>
        <div className="flex items-center gap-3">
          {LEGEND_ITEMS.map(({ label, fill, border }) => (
            <div key={label} className="flex items-center gap-1.5">
              <div
                className="w-3.5 h-3.5 rounded-sm flex-shrink-0"
                style={{
                  backgroundColor: fill,
                  border: border ? '1px solid #d1d5db' : '1px solid transparent',
                }}
              />
              <span className="text-xs text-muted-foreground">{label}</span>
            </div>
          ))}
        </div>
      </div>


      {/* Selected-state device panel */}
      {selectedState && selectedDevices.length > 0 && (
        <div className="px-4 py-3 border-t border-border bg-muted/20">
          <p className="text-xs text-muted-foreground font-medium mb-2">
            {STATE_INFO[selectedState]?.display} — {selectedDevices.length} device{selectedDevices.length !== 1 ? 's' : ''}
          </p>
          <div className="flex flex-wrap gap-2">
            {selectedDevices.map((d) => (
              <div key={d.device} className="flex items-center gap-1.5 bg-white rounded-lg border border-border px-2.5 py-1.5">
                <div className={`w-1.5 h-1.5 rounded-full flex-shrink-0 ${d.isOnline ? 'bg-emerald-500' : 'bg-red-400'}`} />
                <span className="text-xs font-medium">{d.device.replace(/_/g, '-').toUpperCase()}</span>
                {d.site_name && <span className="text-xs text-muted-foreground">· {d.site_name}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default MalaysiaDeviceMap;
