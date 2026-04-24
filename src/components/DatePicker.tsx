import { Button } from '@/components/ui/button';
import { useState, useEffect } from 'react';

interface DatePickerProps {
  startDate: string;
  endDate: string;
  onStartDateChange: (date: string) => void;
  onEndDateChange: (date: string) => void;
  onQuickSelect?: (days: number) => void;
  showQuickSelect?: boolean;
}

export const DatePicker = ({
  startDate,
  endDate,
  onStartDateChange,
  onEndDateChange,
  onQuickSelect,
  showQuickSelect = true,
}: DatePickerProps) => {
  const today = new Date().toISOString().slice(0, 10);
  const [selectedDays, setSelectedDays] = useState<number>(0); // Default to "Today" (0 days)

  // Calculate which quick select button should be active based on date range
  useEffect(() => {
    if (startDate && endDate) {
      const start = new Date(startDate + 'T00:00:00');
      const end = new Date(endDate + 'T00:00:00');
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      
      // Normalize dates to compare only the date part
      const startNormalized = new Date(start.getFullYear(), start.getMonth(), start.getDate());
      const endNormalized = new Date(end.getFullYear(), end.getMonth(), end.getDate());
      const todayNormalized = new Date(today.getFullYear(), today.getMonth(), today.getDate());
      
      // Check if end date is today
      const endIsToday = endNormalized.getTime() === todayNormalized.getTime();
      
      if (endIsToday) {
        const diffTime = todayNormalized.getTime() - startNormalized.getTime();
        const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
        
        // Match to closest quick select option
        if (diffDays === 0) {
          setSelectedDays(0);
        } else if (diffDays >= 1 && diffDays <= 7) {
          setSelectedDays(7);
        } else if (diffDays >= 8 && diffDays <= 30) {
          setSelectedDays(30);
        } else {
          setSelectedDays(-1); // Custom range, no button selected
        }
      } else {
        setSelectedDays(-1); // Custom range, no button selected
      }
    } else {
      // If dates are not set, default to "Today"
      setSelectedDays(0);
    }
  }, [startDate, endDate]);

  const handleQuickSelect = (days: number) => {
    setSelectedDays(days);
    onQuickSelect?.(days);
  };

  return (
    <div className="space-y-6 py-4">
      {/* Quick Select Buttons */}
      {showQuickSelect && onQuickSelect && (
        <div>
          <label className="text-sm font-semibold text-slate-700 mb-3 block">
            Quick Select
          </label>
          <div className="grid grid-cols-3 gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleQuickSelect(0)}
              className={`transition-all border-[1px] border-slate-300 ${
                selectedDays === 0
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'hover:bg-muted'
              }`}
            >
              Today
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleQuickSelect(7)}
              className={`transition-all border-[1px] border-slate-300 ${
                selectedDays === 7
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'hover:bg-muted'
              }`}
            >
              7 Days
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleQuickSelect(30)}
              className={`transition-all border-[1px] border-slate-300 ${
                selectedDays === 30
                  ? 'bg-primary text-primary-foreground border-primary'
                  : 'hover:bg-muted'
              }`}
            >
              30 Days
            </Button>
          </div>
        </div>
      )}

      {/* Date Range Inputs */}
      <div className="space-y-4">
        <div>
          <label className="text-sm font-semibold text-slate-700 mb-2 block">
            Start Date
          </label>
          <input
            type="date"
            value={startDate}
            onChange={(e) => onStartDateChange(e.target.value)}
            max={today}
            className="w-full px-4 py-3 rounded-lg border-2 border-slate-200 focus:border-primary 
              focus:ring-2 focus:ring-primary/20 outline-none transition-all text-slate-700 font-medium"
          />
        </div>

        <div>
          <label className="text-sm font-semibold text-slate-700 mb-2 block">
            End Date
          </label>
          <input
            type="date"
            value={endDate}
            onChange={(e) => onEndDateChange(e.target.value)}
            min={startDate}
            max={today}
            className="w-full px-4 py-3 rounded-lg border-2 border-slate-200 focus:border-primary 
              focus:ring-2 focus:ring-primary/20 outline-none transition-all text-slate-700 font-medium"
          />
        </div>
      </div>

      {/* Selected Range Preview */}
      {startDate && endDate && (
        <div className="bg-primary/10 rounded-lg p-4 border border-primary/20">
          <p className="text-sm font-semibold text-slate-700 mb-1">Selected Range:</p>
          <p className="text-base font-bold text-primary">
            {new Date(startDate).toLocaleDateString('en-MY', { 
              day: '2-digit', 
              month: 'short', 
              year: 'numeric' 
            })}
            {' → '}
            {new Date(endDate).toLocaleDateString('en-MY', { 
              day: '2-digit', 
              month: 'short', 
              year: 'numeric' 
            })}
          </p>
        </div>
      )}
    </div>
  );
};
