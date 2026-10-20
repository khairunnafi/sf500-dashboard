import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Bell } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { cn } from '@/lib/utils';
import type { DisplayAlarm } from '@/hooks/use-maintenance-alerts';
import { checkHint, displayMessage, fmtTime } from '@/lib/alarm-display';

interface AlarmsCardProps {
  alarmEvents: DisplayAlarm[];
  onAck: (eventId: string) => void;
  onResetAutoDosing?: () => Promise<void>;
  dataReady: boolean;
}

const STATUS_BADGE: Record<DisplayAlarm['status'], string> = {
  active: 'border-red-600 bg-red-50 text-red-600',
  acked: 'border-gray-400 bg-gray-100 text-gray-600',
  normalized: 'border-emerald-600 bg-emerald-50 text-emerald-700',
};

const PILL_BUTTON = 'h-6 px-3 shrink-0 self-center rounded-full bg-emerald-700 text-white text-xs font-semibold hover:bg-emerald-800 transition-colors disabled:opacity-50 disabled:cursor-not-allowed';

function AlarmRow({ evt, onAck, onResetAutoDosing }: { evt: DisplayAlarm; onAck: (id: string) => void; onResetAutoDosing?: () => Promise<void> }) {
  const [resetting, setResetting] = useState(false);
  const navigate = useNavigate();
  const isMaintenance = evt.eventId.startsWith('maint:');

  const isActive = evt.status === 'active';
  const isAcked = evt.status === 'acked';
  const isNormalized = evt.status === 'normalized';

  const statusLabel = isActive
    ? 'Active'
    : isAcked
    ? `Acknowledged${evt.ackedAt ? ` ${fmtTime(evt.ackedAt)}` : ''}`
    : `Normalized${evt.normalizedAt ? ` ${fmtTime(evt.normalizedAt)}` : ''}`;

  const byName =
    isAcked || isNormalized
      ? (evt.ackedByName ?? (isNormalized ? 'System' : null))
      : null;

  const message = displayMessage(evt.message);
  const hint = isActive && !isMaintenance ? checkHint(evt.alarmId) : undefined;

  return (
    <li className={cn('flex items-start gap-3 rounded-md border border-border bg-muted/40 px-3 py-2.5', isAcked && 'opacity-60')}>
      <div className="min-w-0 flex-1">
        <p className="text-[15px] leading-snug font-medium text-foreground line-clamp-2" title={message}>
          {message}
        </p>
        <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{fmtTime(evt.triggeredAt)}</span>
          {isMaintenance && (
            <span className={cn('rounded-full border px-2 py-px text-[11px] font-semibold', evt.upcoming ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-amber-600 bg-amber-50 text-amber-700')}>
              {evt.upcoming ? 'Upcoming' : 'Maintenance'}
            </span>
          )}
          {!evt.upcoming && (
            <span className={cn('rounded-full border px-2 py-px text-[11px] font-semibold', STATUS_BADGE[evt.status])}>
              {statusLabel}
            </span>
          )}
          {byName && <span>by {byName}</span>}
        </p>
        {hint && <p className="mt-1 text-xs text-foreground/80">{hint}</p>}
      </div>
      {isMaintenance && evt.alarmId === 'warranty_due' ? (
        <button type="button" onClick={() => onAck(evt.eventId)} aria-label="Acknowledge" className={PILL_BUTTON}>
          Ack
        </button>
      ) : isMaintenance ? (
        <button type="button" onClick={() => navigate('/maintenance')} aria-label="Open Maintenance" className={PILL_BUTTON}>
          Open
        </button>
      ) : isActive && evt.alarmId === 'auto_dosing_alarm' && onResetAutoDosing ? (
        <button
          type="button"
          disabled={resetting}
          onClick={async () => {
            setResetting(true);
            try {
              await onResetAutoDosing();
              onAck(evt.eventId);
            } finally {
              setResetting(false);
            }
          }}
          aria-label="Reset auto-dosing"
          className={PILL_BUTTON}
        >
          Reset
        </button>
      ) : isActive ? (
        <button
          type="button"
          onClick={() => onAck(evt.eventId)}
          aria-label={hint ? 'Check and acknowledge' : 'Acknowledge'}
          className={PILL_BUTTON}
        >
          {hint ? 'Check' : 'Ack'}
        </button>
      ) : null}
    </li>
  );
}

const AlarmsCard = ({ alarmEvents, onAck, onResetAutoDosing, dataReady }: AlarmsCardProps) => {
  const ordered = [
    ...alarmEvents.filter(e => e.status === 'active'),
    ...alarmEvents.filter(e => e.status === 'acked'),
    ...alarmEvents.filter(e => e.status === 'normalized'),
  ];

  const activeCount = alarmEvents.filter(e => e.status === 'active' && !e.upcoming).length;
  const isChecking = activeCount === 0 && !dataReady;

  return (
    <Card id="alarms-card" className="
      shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm
      transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1
      rounded-2xl overflow-hidden relative group h-full flex flex-col
    ">
      <div className="absolute inset-0 bg-muted/20" />

      <CardHeader className="pb-4 bg-muted/50 relative z-10 shrink-0">
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
              <Bell className="h-6 w-6 text-primary" />
            </div>
            <span>Alarms</span>
          </CardTitle>
          <Badge
            variant={activeCount > 0 ? 'destructive' : 'default'}
            className={cn(
              'font-semibold px-4 py-2 rounded-full text-sm border-0',
              activeCount === 0 && !isChecking && 'bg-primary text-primary-foreground',
              isChecking && 'bg-slate-200 text-slate-600',
            )}
          >
            {activeCount > 0 ? `${activeCount} Active` : isChecking ? 'Checking…' : 'Clear'}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="relative z-10 flex-1 flex flex-col min-h-0">
        {ordered.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-center py-8 min-h-0">
            <div>
              <Bell className="h-12 w-12 mx-auto mb-3 text-slate-300" />
              <p className="text-sm text-slate-500">{isChecking ? 'Checking for alarms…' : 'No active alarms'}</p>
            </div>
          </div>
        ) : (
          // Absolute inner box so the list never adds to the card's height:
          // the grid (auto-rows-fr) sizes the card, the list scrolls inside it.
          <div className="relative flex-1 min-h-0">
            <ul className="absolute inset-0 overflow-y-auto overscroll-contain space-y-1.5 pr-3">
              {ordered.map(evt => (
                <AlarmRow key={evt.eventId} evt={evt} onAck={onAck} onResetAutoDosing={onResetAutoDosing} />
              ))}
            </ul>
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default AlarmsCard;
