import { cn } from '@/lib/utils';

// Firmware phase lengths (Microcontroller config.h: PRE_MIX_DURATION, POST_MIX_DURATION).
export const PRE_MIX_MS = 15_000;
export const POST_MIX_MS = 30_000;

export interface CycleTimes {
  preStart: number;
  doseStart: number;
  doseEnd: number;
  postEnd: number;
}

interface AutoDosingTimelineProps {
  phase: 'pre_mix' | 'dosing' | 'post_mix';
  mixing: boolean;
  times: CycleTimes;
  now: number;
  dosingName: string;
  mixingName: string;
  plug?: { name: string; remainingMs: number; totalMs: number; paused: boolean } | null;
  action?: React.ReactNode;
}

const PHASE_LABEL: Record<AutoDosingTimelineProps['phase'], string> = {
  pre_mix: 'Pre-mix',
  dosing: 'Dose',
  post_mix: 'Post-mix',
};

const fmt = (ms: number) => {
  const s = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

// Ring geometry (viewBox units; the SVG scales to its container).
const R = 30;
const C = 2 * Math.PI * R;

// One ring per pump, each filling on its own timer. The plug is a manual
// timer, not part of the cycle, so it gets a ring on its own start/end too.
const AutoDosingTimeline = ({ phase, mixing, times, now, dosingName, mixingName, plug, action }: AutoDosingTimelineProps) => {
  const pump = (id: string, name: string, start: number, end: number, stroke: string, track: string, text: string) => ({
    id, name, stroke, track, text,
    frac: Math.min(1, Math.max(0, (now - start) / Math.max(1, end - start))),
    label: now < start ? `in ${fmt(start - now)}` : now >= end ? 'Done' : fmt(end - now),
    muted: now < start || now >= end,
  });
  const rings = [
    ...(mixing ? [pump('mix', mixingName, times.preStart, times.postEnd, 'stroke-sky-600', 'stroke-sky-100', 'text-sky-700')] : []),
    pump('dose', dosingName, times.doseStart, times.doseEnd, 'stroke-emerald-700', 'stroke-emerald-100', 'text-emerald-700'),
    ...(plug ? [{
      id: 'plug', name: plug.paused ? `${plug.name} · Paused` : plug.name,
      stroke: 'stroke-amber-700', track: 'stroke-amber-100', text: 'text-amber-700',
      frac: Math.min(1, Math.max(0, 1 - plug.remainingMs / Math.max(1, plug.totalMs))),
      label: fmt(plug.remainingMs),
      muted: plug.paused,
    }] : []),
  ];

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-bold text-foreground">
          Dosing cycle<span className="font-medium text-muted-foreground"> · {PHASE_LABEL[phase]}</span>
        </h3>
        {action}
      </div>
      <div className="flex flex-1 items-center justify-evenly pt-3">
        {rings.map(r => {
          return (
            <div key={r.id} className="flex flex-col items-center gap-2">
              <div className="relative size-28">
                <svg viewBox="0 0 76 76" className="size-full -rotate-90" aria-hidden="true">
                  <circle cx="38" cy="38" r={R} fill="none" strokeWidth="7" className={r.track} />
                  <circle
                    cx="38" cy="38" r={R} fill="none" strokeWidth="7" strokeLinecap="round"
                    className={cn(r.stroke, 'transition-[stroke-dashoffset] duration-1000 ease-linear motion-reduce:transition-none')}
                    strokeDasharray={C}
                    strokeDashoffset={C * (1 - r.frac)}
                  />
                </svg>
                <span className={cn(
                  'absolute inset-0 flex items-center justify-center text-lg font-semibold tabular-nums',
                  r.muted ? 'text-muted-foreground' : r.text,
                )}>
                  {r.label}
                </span>
              </div>
              <span className="text-sm font-medium text-foreground">{r.name}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

export default AutoDosingTimeline;
