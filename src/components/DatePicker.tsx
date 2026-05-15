import { Button } from '@/components/ui/button';
import { Info } from 'lucide-react';
import { useState, useEffect } from 'react';

interface DatePickerProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  onQuickSelect?: (days: number) => void;
  showQuickSelect?: boolean;
}

const PRESET_TODAY   =   0;
const PRESET_WEEK    =   7;
const PRESET_MONTH   =  30;
const PRESET_CUSTOM  = -99;

export const DatePicker = ({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onQuickSelect,
  showQuickSelect = true,
}: DatePickerProps) => {
  const today = new Date().toISOString().slice(0, 10);
  const minDate = (() => {
    const d = new Date();
    d.setDate(d.getDate() - 90);
    return d.toISOString().slice(0, 10);
  })();

  const [selectedDays, setSelectedDays] = useState<number>(PRESET_TODAY);

  useEffect(() => {
    if (!startDate || !endDate) {
      setSelectedDays(PRESET_TODAY);
      return;
    }

    const start     = new Date(startDate + 'T00:00:00');
    const end       = new Date(endDate   + 'T00:00:00');
    const todayDate = new Date();
    todayDate.setHours(0, 0, 0, 0);

    const startNorm = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const endNorm   = new Date(end.getFullYear(),   end.getMonth(),   end.getDate());
    const todayNorm = new Date(todayDate.getFullYear(), todayDate.getMonth(), todayDate.getDate());

    const endIsToday = endNorm.getTime() === todayNorm.getTime();
    if (endIsToday) {
      const diffDays = Math.round(
        (todayNorm.getTime() - startNorm.getTime()) / (1000 * 60 * 60 * 24)
      );
      if (diffDays === PRESET_TODAY)  { setSelectedDays(PRESET_TODAY);  return; }
      if (diffDays === PRESET_WEEK)   { setSelectedDays(PRESET_WEEK);   return; }
      if (diffDays === PRESET_MONTH)  { setSelectedDays(PRESET_MONTH);  return; }
    }

    setSelectedDays(PRESET_CUSTOM);
  }, [startDate, endDate]);

  const handleQuickSelect = (days: number) => {
    setSelectedDays(days);
    onQuickSelect?.(days);
  };

  const activeClass   = 'bg-primary text-primary-foreground border-primary';
  const inactiveClass = 'hover:bg-emerald-600 hover:text-white hover:border-emerald-600';
  const baseClass     = 'rounded-full transition-colors border-[1px] border-slate-300 text-xs';

  return (
    <div className="space-y-3 py-1">
      {/* Quick Select */}
      {showQuickSelect && onQuickSelect && (
        <div>
          <label className="text-xs font-semibold text-slate-600 mb-1.5 block">
            Quick Select
          </label>
          <div className="grid grid-cols-3 gap-2 mb-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleQuickSelect(PRESET_TODAY)}
              className={`${baseClass} ${selectedDays === PRESET_TODAY ? activeClass : inactiveClass}`}
            >
              Today
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleQuickSelect(PRESET_WEEK)}
              className={`${baseClass} ${selectedDays === PRESET_WEEK ? activeClass : inactiveClass}`}
            >
              Last 7 Days
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleQuickSelect(PRESET_MONTH)}
              className={`${baseClass} ${selectedDays === PRESET_MONTH ? activeClass : inactiveClass}`}
            >
              Last 30 Days
            </Button>
          </div>
        </div>
      )}

      {/* Date Range Inputs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label className="text-xs font-semibold text-slate-600 mb-1.5 block">
            Start Date
          </label>
          <div className="grid grid-cols-1 overflow-hidden">
            <input
              type="date"
              value={startDate}
              onChange={(e) => onStartDateChange(e.target.value)}
              min={minDate}
              max={today}
              className="w-full min-w-0 appearance-none px-3 py-2.5 rounded-lg border-2 border-slate-200 focus:border-primary
                focus:ring-2 focus:ring-primary/20 outline-none transition-all text-slate-700 text-sm font-medium
                [&::-webkit-calendar-picker-indicator]:w-0 [&::-webkit-calendar-picker-indicator]:m-0 [&::-webkit-calendar-picker-indicator]:p-0"
            />
          </div>
        </div>

        <div>
          <label className="text-xs font-semibold text-slate-600 mb-1.5 block">
            End Date
          </label>
          <div className="grid grid-cols-1 overflow-hidden">
            <input
              type="date"
              value={endDate}
              onChange={(e) => onEndDateChange(e.target.value)}
              min={startDate}
              max={today}
              className="w-full min-w-0 appearance-none px-3 py-2.5 rounded-lg border-2 border-slate-200 focus:border-primary
                focus:ring-2 focus:ring-primary/20 outline-none transition-all text-slate-700 text-sm font-medium
                [&::-webkit-calendar-picker-indicator]:w-0 [&::-webkit-calendar-picker-indicator]:m-0 [&::-webkit-calendar-picker-indicator]:p-0"
            />
          </div>
        </div>
      </div>

      <p className="flex items-center gap-1 text-xs text-slate-400 -mt-1">
        <Info size={11} className="shrink-0" />
        Data available for the last 90 days
      </p>
    </div>
  );
};
