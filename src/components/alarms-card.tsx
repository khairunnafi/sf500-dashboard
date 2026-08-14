import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  Bell,
  Check,
  RotateCcw,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AlarmEvent } from '@/hooks/use-alarms';
import { fmtTime } from '@/lib/alarm-display';

interface AlarmsCardProps {
  alarmEvents: AlarmEvent[];
  onAck: (eventId: string) => void;
  onResetAutoDosing?: () => Promise<void>;
  dataReady: boolean;
}

const ITEMS_PER_PAGE = 4;

// ─── Sub-components ───────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: AlarmEvent['status'] }) {
  if (status === 'active') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-semibold text-red-600 border border-red-200 whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-red-500 animate-pulse" />
        Active
      </span>
    );
  }
  if (status === 'acked') {
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-gray-100 px-2 py-0.5 text-[11px] font-semibold text-gray-500 border border-gray-200 whitespace-nowrap">
        <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
        Acknowledged
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-600 border border-emerald-200 whitespace-nowrap">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      Normalized
    </span>
  );
}

function AlarmRow({ evt, onAck, onResetAutoDosing }: { evt: AlarmEvent; onAck: (id: string) => void; onResetAutoDosing?: () => Promise<void> }) {
  const [resetting, setResetting] = useState(false);

  const isActive = evt.status === 'active';
  const isAcked = evt.status === 'acked';
  const isNormalized = evt.status === 'normalized';

  const resolvedTime =
    isNormalized && evt.normalizedAt
      ? fmtTime(evt.normalizedAt)
      : isAcked && evt.ackedAt
      ? fmtTime(evt.ackedAt)
      : null;

  const byName =
    isAcked || isNormalized
      ? (evt.ackedByName ?? (isNormalized ? 'System' : null))
      : null;

  return (
    <TableRow className={cn(isAcked && 'opacity-60')}>
      {/* py-2 on all cells = compact rows; remove py-2 to restore default p-4 row height */}
      <TableCell className="text-sm pl-4 py-2">
        {evt.message}
      </TableCell>
      <TableCell className="w-[72px] text-xs text-muted-foreground whitespace-nowrap text-center py-2">
        {fmtTime(evt.triggeredAt)}
      </TableCell>
      <TableCell className="w-[120px] py-2">
        <div className="flex flex-col items-center gap-0.5">
          <StatusBadge status={evt.status} />
          {resolvedTime && (
            <span className="text-[10px] text-muted-foreground">{resolvedTime}</span>
          )}
        </div>
      </TableCell>
      <TableCell className="w-[80px] text-xs text-muted-foreground text-center py-2">
        {byName ?? <span className="italic text-slate-400">—</span>}
      </TableCell>
      <TableCell className="w-[44px] pr-3 py-2">
        {isActive && evt.alarmId === 'auto_dosing_alarm' && onResetAutoDosing ? (
          <Button
            size="sm"
            variant="ghost"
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
            className="h-6 w-6 p-0 rounded-full text-muted-foreground hover:text-foreground"
            title="Reset auto-dosing"
          >
            <RotateCcw className={cn('h-3 w-3', resetting && 'animate-spin')} />
          </Button>
        ) : isActive ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => onAck(evt.eventId)}
            className="h-6 w-6 p-0 rounded-full text-muted-foreground hover:text-foreground"
            title="Acknowledge"
          >
            <Check className="h-3 w-3" />
          </Button>
        ) : null}
      </TableCell>
    </TableRow>
  );
}

// ─── Card ────────────────────────────────────────────────────────────────────

const AlarmsCard = ({ alarmEvents, onAck, onResetAutoDosing, dataReady }: AlarmsCardProps) => {
  const [page, setPage] = useState(1);

  const ordered = [
    ...alarmEvents.filter(e => e.status === 'active'),
    ...alarmEvents.filter(e => e.status === 'acked'),
    ...alarmEvents.filter(e => e.status === 'normalized'),
  ];

  const totalPages = Math.max(1, Math.ceil(ordered.length / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pageEvents = ordered.slice((safePage - 1) * ITEMS_PER_PAGE, safePage * ITEMS_PER_PAGE);

  const activeCount = alarmEvents.filter(e => e.status === 'active').length;
  // "Clear" claims a completed check — while we're still waiting on the first
  // live reading this session, an empty list just means "nothing hydrated
  // yet," not "confirmed fine." Only show that distinction when the badge
  // would otherwise be green with nothing to back it up.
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

      <CardContent className="relative z-10 flex-1 flex flex-col overflow-hidden min-h-0">
        {ordered.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-center py-8 min-h-0">
            <div>
              <Bell className="h-12 w-12 mx-auto mb-3 text-slate-300" />
              <p className="text-sm text-slate-500">{isChecking ? 'Checking for alarms…' : 'No active alarms'}</p>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-slate-300 overflow-hidden">
            <div className="overflow-x-auto">
              <Table className="[&_tr]:border-slate-300">
                <TableHeader>
                  <TableRow>
                    <TableHead className="pl-4">Alarm</TableHead>
                    <TableHead className="w-[72px] text-center">Since</TableHead>
                    <TableHead className="w-[120px] text-center">Status</TableHead>
                    <TableHead className="w-[80px] text-center">By</TableHead>
                    <TableHead className="w-[44px]" />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pageEvents.map(evt => (
                    <AlarmRow key={evt.eventId} evt={evt} onAck={onAck} onResetAutoDosing={onResetAutoDosing} />
                  ))}
                </TableBody>
              </Table>
            </div>
            {totalPages > 1 && (
              <div className="flex items-center justify-between px-4 py-2 border-t border-slate-300 bg-muted/30">
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={safePage === 1}
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5 mr-1" />
                  Prev
                </Button>
                <span className="text-xs text-muted-foreground">
                  Page {safePage} of {totalPages}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={safePage === totalPages}
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  className="h-7 px-2 text-xs text-muted-foreground hover:text-foreground disabled:opacity-40"
                >
                  Next
                  <ChevronRight className="h-3.5 w-3.5 ml-1" />
                </Button>
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
};

export default AlarmsCard;
