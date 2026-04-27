import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Bell, Check, AlertCircle, AlertTriangle, Info, ChevronLeft, ChevronRight } from 'lucide-react';
import type { Alarm } from '@/hooks/use-alarms';

interface AlarmsCardProps {
  alarms: Alarm[];
  onAck: (id: string) => void;
}

const ITEMS_PER_PAGE = 4;

const severityIcon = {
  critical: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

const AlarmsCard = ({ alarms, onAck }: AlarmsCardProps) => {
  const [page, setPage] = useState(1);

  const activeAlarms = alarms.filter(a => !a.acked);
  const ackedAlarms = alarms.filter(a => a.acked);
  const allAlarms = [...activeAlarms, ...ackedAlarms];

  const totalPages = Math.max(1, Math.ceil(allAlarms.length / ITEMS_PER_PAGE));
  const safePage = Math.min(page, totalPages);
  const pageAlarms = allAlarms.slice((safePage - 1) * ITEMS_PER_PAGE, safePage * ITEMS_PER_PAGE);

  return (
    <Card className="
      shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm
      transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1
      rounded-2xl overflow-hidden relative group h-full flex flex-col
    ">
      <div className="absolute inset-0 bg-muted/20" />

      <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
              <Bell className="h-6 w-6 text-primary" />
            </div>
            <span>Alarms</span>
          </CardTitle>
          <Badge
            variant={activeAlarms.length > 0 ? 'destructive' : 'default'}
            className={`font-semibold px-4 py-2 rounded-full text-sm border-0 ${
              activeAlarms.length === 0 ? 'bg-primary text-primary-foreground' : ''
            }`}
          >
            {activeAlarms.length === 0 ? 'Clear' : `${activeAlarms.length} Active`}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="relative z-10 flex-1 flex flex-col p-4 gap-2">
        {allAlarms.length === 0 ? (
          <div className="flex items-center justify-center flex-1">
            <p className="text-sm text-muted-foreground font-sans">No active alarms</p>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-2">
              {pageAlarms.map(alarm => {
                const Icon = severityIcon[alarm.severity];

                if (alarm.acked) {
                  return (
                    <div key={alarm.id} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-gray-50 px-4 py-2.5 opacity-50">
                      <Icon className="h-4 w-4 shrink-0 text-gray-400" />
                      <p className="flex-1 text-sm text-gray-400 font-sans line-through min-w-0">{alarm.text}</p>
                      <span className="text-xs text-gray-500 bg-gray-200 px-2.5 py-1 rounded-md font-sans shrink-0 whitespace-nowrap">
                        Acknowledged
                      </span>
                    </div>
                  );
                }

                return (
                  <div key={alarm.id} className="flex items-center gap-3 rounded-xl border border-gray-200 bg-white px-4 py-2.5">
                    <Icon className="h-4 w-4 shrink-0 text-muted-foreground" />
                    <p className="flex-1 text-sm font-medium text-foreground font-sans min-w-0">{alarm.text}</p>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {alarm.actionLabel && alarm.onAction && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={alarm.onAction}
                          className="text-xs h-7 px-3 font-sans"
                        >
                          {alarm.actionLabel}
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => onAck(alarm.id)}
                        className="h-7 w-7 p-0 rounded-full text-muted-foreground hover:text-foreground"
                        title="Acknowledge"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-1 border-t border-gray-100">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPage(p => Math.max(1, p - 1))}
                  disabled={safePage === 1}
                  className="h-7 w-7 p-0"
                >
                  <ChevronLeft className="h-4 w-4" />
                </Button>
                <span className="text-xs text-muted-foreground font-sans">
                  {safePage} / {totalPages}
                </span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                  disabled={safePage === totalPages}
                  className="h-7 w-7 p-0"
                >
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};

export default AlarmsCard;
