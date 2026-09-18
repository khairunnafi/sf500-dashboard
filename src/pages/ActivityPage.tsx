import { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelectedDevice } from '@/hooks/useSelectedDevice';
import { fetchActivityLog, fetchActivityOwners, type ActivityLogEntry, type ActivityOwner } from '@/lib/supabase';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Calendar } from '@/components/ui/calendar';
import { ChevronLeft, ChevronRight, Search, CalendarIcon, X } from 'lucide-react';
import type { DateRange } from 'react-day-picker';

const CATEGORIES = ['relay', 'dosing', 'schedule', 'config', 'alarm', 'system', 'plug', 'maintenance'] as const;
const PAGE_SIZE = 20;

const CATEGORY_STYLE: Record<string, string> = {
  relay:       'bg-blue-100 text-blue-700',
  dosing:      'bg-purple-100 text-purple-700',
  schedule:    'bg-green-100 text-green-700',
  config:      'bg-amber-100 text-amber-700',
  alarm:       'bg-red-100 text-red-700',
  system:      'bg-slate-100 text-slate-600',
  plug:        'bg-cyan-100 text-cyan-700',
  maintenance: 'bg-orange-100 text-orange-700',
};

type DatePreset = 'today' | '7d' | 'custom';

function formatTime(ts: string): { date: string; time: string } {
  const d = new Date(ts);
  const day = String(d.getDate()).padStart(2, '0');
  const mon = d.toLocaleString('en-GB', { month: 'short' });
  const h = d.getHours();
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  const ampm = h >= 12 ? 'PM' : 'AM';
  const h12 = String(h % 12 || 12).padStart(2, '0');
  return { date: `${day} ${mon}`, time: `${h12}:${mm}:${ss}${ampm}` };
}

function formatShortDate(d: Date) {
  return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

const ActivityPage = () => {
  const navigate = useNavigate();
  const selectedDeviceName = useSelectedDevice();

  const [categoryFilter, setCategoryFilter] = useState('all');
  const [ownerFilter, setOwnerFilter] = useState('all');
  const [datePreset, setDatePreset] = useState<DatePreset>('7d');
  const [customRange, setCustomRange] = useState<DateRange | undefined>(undefined);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [entries, setEntries] = useState<ActivityLogEntry[]>([]);
  const [count, setCount] = useState(0);
  const [owners, setOwners] = useState<ActivityOwner[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const totalPages = Math.max(1, Math.ceil(count / PAGE_SIZE));

  // Debounce search input → server query
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => setSearchQuery(searchInput), 400);
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current); };
  }, [searchInput]);

  // Reset page when any filter changes
  useEffect(() => {
    setPage(1);
  }, [selectedDeviceName, categoryFilter, ownerFilter, datePreset, customRange, searchQuery]);

  // Load owner list for dropdown
  useEffect(() => {
    if (!selectedDeviceName) { setOwners([]); return; }
    fetchActivityOwners(selectedDeviceName).then(setOwners);
  }, [selectedDeviceName]);

  const getDateBounds = useCallback(() => {
    if (datePreset === 'today') {
      const d = new Date();
      d.setHours(0, 0, 0, 0);
      return { from: d.toISOString(), to: undefined };
    }
    if (datePreset === '7d') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      return { from: d.toISOString(), to: undefined };
    }
    if (datePreset === 'custom' && customRange?.from) {
      const to = customRange.to
        ? (() => { const d = new Date(customRange.to); d.setHours(23, 59, 59, 999); return d.toISOString(); })()
        : undefined;
      return { from: customRange.from.toISOString(), to };
    }
    return { from: undefined, to: undefined };
  }, [datePreset, customRange]);

  const load = useCallback(async () => {
    if (!selectedDeviceName) { setEntries([]); setCount(0); return; }
    setIsLoading(true);
    const { from, to } = getDateBounds();
    const { data, count } = await fetchActivityLog({
      device: selectedDeviceName,
      category: categoryFilter !== 'all' ? categoryFilter : undefined,
      ownerFilter: ownerFilter !== 'all' ? ownerFilter : undefined,
      search: searchQuery || undefined,
      from,
      to,
      page,
      pageSize: PAGE_SIZE,
    });
    setEntries(data);
    setCount(count);
    setIsLoading(false);
  }, [selectedDeviceName, categoryFilter, ownerFilter, searchQuery, getDateBounds, page]);

  useEffect(() => { load(); }, [load]);

  const customRangeLabel = () => {
    if (!customRange?.from) return 'Custom Range';
    if (!customRange.to) return formatShortDate(customRange.from);
    return `${formatShortDate(customRange.from)} – ${formatShortDate(customRange.to)}`;
  };

  const handleCalendarSelect = (range: DateRange | undefined) => {
    setCustomRange(range);
    if (range?.from && range?.to) setCalendarOpen(false);
  };

  const clearCustomRange = (e: React.MouseEvent) => {
    e.stopPropagation();
    setCustomRange(undefined);
    setDatePreset('7d');
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-100 to-slate-200 p-4 sm:p-6 font-sans">
      <div className="relative z-10 max-w-6xl mx-auto">

        {/* Header */}
        <div className="mb-6 space-y-4">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="text-sm text-foreground hover:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center gap-2"
          >
            ← Back
          </button>
          <div className="text-center">
            <h1 className="text-4xl font-bold text-foreground">Activity Log</h1>
            {selectedDeviceName && (
              <p className="text-sm text-muted-foreground mt-1">
                {selectedDeviceName.replace(/_/g, '-').toUpperCase()}
              </p>
            )}
          </div>
        </div>

        {/* Card */}
        <div className="bg-white/90 backdrop-blur-sm rounded-2xl shadow-lg border border-slate-200 overflow-hidden">

          {/* Filter bar */}
          <div className="px-6 py-4 border-b border-slate-200 space-y-3">

            {/* Row 1: search + dropdowns */}
            <div className="flex flex-wrap gap-3 items-center">
              {/* Search */}
              <div className="relative flex-1 min-w-[200px]">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search activity..."
                  value={searchInput}
                  onChange={e => setSearchInput(e.target.value)}
                  className="pl-9 bg-white border-slate-200 text-sm"
                />
              </div>

              {/* Category */}
              <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                <SelectTrigger className="w-auto gap-2 text-sm border-slate-200 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Categories</SelectItem>
                  {CATEGORIES.map(c => (
                    <SelectItem key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</SelectItem>
                  ))}
                </SelectContent>
              </Select>

              {/* Owner */}
              <Select value={ownerFilter} onValueChange={setOwnerFilter}>
                <SelectTrigger className="w-auto gap-2 text-sm border-slate-200 bg-white">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Owners</SelectItem>
                  <SelectItem value="__device__">Device</SelectItem>
                  {owners.map(o => <SelectItem key={o.id} value={o.id}>{o.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>

            {/* Row 2: date presets */}
            <div className="flex gap-2 flex-wrap">
              {(['today', '7d'] as const).map(p => (
                <button
                  key={p}
                  type="button"
                  onClick={() => setDatePreset(p)}
                  className={`px-3 py-1.5 text-sm rounded-lg border transition-colors ${
                    datePreset === p
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-white text-foreground border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {p === 'today' ? 'Today' : '7 Days'}
                </button>
              ))}

              {/* Custom Range */}
              <Popover open={calendarOpen} onOpenChange={setCalendarOpen}>
                <div
                  className={`inline-flex items-center text-sm rounded-lg border transition-colors ${
                    datePreset === 'custom'
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-white text-foreground border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <PopoverTrigger asChild>
                    <button
                      type="button"
                      onClick={() => setDatePreset('custom')}
                      className={`inline-flex items-center gap-2 pl-3 py-1.5 ${
                        datePreset === 'custom' && customRange?.from ? 'pr-1' : 'pr-3'
                      }`}
                    >
                      <CalendarIcon className="h-3.5 w-3.5" />
                      {datePreset === 'custom' ? customRangeLabel() : 'Custom Range'}
                    </button>
                  </PopoverTrigger>
                  {datePreset === 'custom' && customRange?.from && (
                    <button
                      type="button"
                      onClick={clearCustomRange}
                      aria-label="Clear custom date range"
                      className="pl-1 pr-3 py-1.5 opacity-60 hover:opacity-100"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <PopoverContent className="w-auto p-0" align="start">
                  <Calendar
                    mode="range"
                    selected={customRange}
                    onSelect={handleCalendarSelect}
                    numberOfMonths={1}
                    disabled={{ after: new Date() }}
                  />
                </PopoverContent>
              </Popover>
            </div>
          </div>

          {/* Table */}
          <div className="p-6">
            {!selectedDeviceName ? (
              <div className="py-16 text-center text-muted-foreground text-sm">No device selected</div>
            ) : isLoading ? (
              <div className="py-16 text-center text-muted-foreground text-sm">Loading…</div>
            ) : entries.length === 0 ? (
              <div className="py-16 text-center text-muted-foreground text-sm">No activity records found</div>
            ) : (
              <div className="rounded-xl border border-slate-200 overflow-hidden">
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead className="w-28">Time</TableHead>
                        <TableHead className="w-28">Category</TableHead>
                        <TableHead>Action</TableHead>
                        <TableHead className="w-36">Owner</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {entries.map((entry) => (
                        <TableRow key={entry.id}>
                          <TableCell className="text-xs text-muted-foreground w-28">
                            <span className="block">{formatTime(entry.created_at).date}</span>
                            <span className="block">{formatTime(entry.created_at).time}</span>
                          </TableCell>
                          <TableCell>
                            <span className={`text-xs font-medium px-2.5 py-1 rounded-full ${CATEGORY_STYLE[entry.category] ?? 'bg-slate-100 text-slate-600'}`}>
                              {entry.category}
                            </span>
                          </TableCell>
                          <TableCell className="text-sm">{entry.action}</TableCell>
                          <TableCell className="text-xs text-muted-foreground">
                            {entry.owner_name ?? <span className="italic text-slate-400">Device</span>}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center justify-between px-4 py-3 border-t border-slate-200 bg-slate-50/50">
                    <span className="text-xs text-muted-foreground">
                      Page {page} of {totalPages} · {count.toLocaleString()} records
                    </span>
                    <div className="flex gap-1">
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => setPage(p => Math.max(1, p - 1))}
                        disabled={page === 1}
                        aria-label="Previous page"
                      >
                        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                      </Button>
                      <Button
                        variant="outline"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                        disabled={page === totalPages}
                        aria-label="Next page"
                      >
                        <ChevronRight className="h-4 w-4" aria-hidden="true" />
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default ActivityPage;
