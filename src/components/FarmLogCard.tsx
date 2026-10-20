import { useCallback, useEffect, useRef, useState } from 'react';
import { BookOpen, Filter, Loader2, Plus, Trash2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { addFarmLogEntry, deleteFarmLogEntry, fetchFarmLog, logActivity } from '@/lib/supabase';
import { FARM_LOG_CATEGORIES, farmLogCategory, farmLogSentence, farmLogSummary, formatAmount, whenLabel, type FarmLogCategory, type FarmLogEntry, type FarmLogUnit } from '@/lib/farm-log';
import { cn } from '@/lib/utils';

interface FarmLogCardProps {
  deviceName?: string | null;
}

const PAGE_SIZE = 20;

const FIELD_CLASS = 'text-sm py-2.5 border-border focus:border-primary focus:ring-primary/20';

// <input type="datetime-local"> wants local "YYYY-MM-DDTHH:mm", not UTC
function nowLocalInput(): string {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
}

const fullDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

const FarmLogCard = ({ deviceName }: FarmLogCardProps) => {
  const { toast } = useToast();
  const [entries, setEntries] = useState<FarmLogEntry[]>([]);
  const [total, setTotal] = useState(0);                 // every entry on the device (the "Total logs" subtitle)
  const [filteredTotal, setFilteredTotal] = useState(0);  // entries matching the current filter
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<'all' | FarmLogCategory>('all');

  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [category, setCategory] = useState<FarmLogCategory>('fertiliser');
  // amount is held as a string so the field can be cleared; parsed only on save
  const [amountText, setAmountText] = useState('');
  const [unit, setUnit] = useState<FarmLogUnit>('kg');
  // date and time are separate inputs ("YYYY-MM-DD", "HH:mm"), combined into `when` below
  const [whenDate, setWhenDate] = useState(() => nowLocalInput().slice(0, 10));
  const [whenTime, setWhenTime] = useState(() => nowLocalInput().slice(11));
  const [note, setNote] = useState('');

  const [deleteTarget, setDeleteTarget] = useState<FarmLogEntry | null>(null);

  // The timeline shows the latest `limit` entries; "Load more" raises it by one page.
  const [limit, setLimit] = useState(PAGE_SIZE);

  // Only the newest request may update the list, so a slow response for a previous device or page size cannot overwrite it
  const requestId = useRef(0);

  const load = useCallback(async () => {
    const id = ++requestId.current;
    if (!deviceName) { setEntries([]); setTotal(0); setFilteredTotal(0); setLoading(false); return; }
    setLoading(true);
    const res = await fetchFarmLog(deviceName, limit, filter === 'all' ? undefined : filter);
    if (id !== requestId.current) return;
    setEntries(res.entries);
    setFilteredTotal(res.total);
    setTotal(res.all);
    setLoading(false);
  }, [deviceName, limit, filter]);

  useEffect(() => { setFilter('all'); setLimit(PAGE_SIZE); }, [deviceName]);
  useEffect(() => { void load(); }, [load]);

  const hasAmount = amountText.trim() !== '';
  const amount = Number(amountText);
  const maxWhen = nowLocalInput();
  const when = whenDate && whenTime ? `${whenDate}T${whenTime}` : '';
  // the amount is required: an entry must say how much, the note is the optional part
  const valid = when !== '' && when <= maxWhen && hasAmount && Number.isFinite(amount) && amount > 0;

  const chooseCategory = (id: FarmLogCategory) => {
    // a note picked from the old category's quick-picks does not carry over to the new one
    if (farmLogCategory(category).notes.includes(note)) setNote('');
    setCategory(id);
    setUnit(farmLogCategory(id).units[0]);
  };

  const openDialog = () => {
    chooseCategory('fertiliser');
    const now = nowLocalInput();
    setAmountText(''); setNote(''); setWhenDate(now.slice(0, 10)); setWhenTime(now.slice(11));
    setOpen(true);
  };

  const handleSave = async () => {
    if (!deviceName || !valid) return;
    setSaving(true);
    const res = await addFarmLogEntry(deviceName, {
      logged_at: new Date(when).toISOString(),
      category,
      amount,
      unit,
      note,
    });
    setSaving(false);
    if (!res.success) {
      toast({ variant: 'destructive', title: 'Could not save entry', description: res.error });
      return;
    }
    // One activity-log row per entry added or deleted (under the existing 'maintenance' category)
    logActivity({
      device: deviceName,
      category: 'maintenance',
      action: `Farm log added: ${farmLogSummary({ category, amount, unit, note: note.trim() || null })}`,
      detail: { farmLog: true, category, amount, unit, note: note.trim() || null },
    });
    setOpen(false);
    void load();
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    const entry = deleteTarget;
    const res = await deleteFarmLogEntry(entry.id);
    setDeleteTarget(null);
    if (!res.success) {
      toast({ variant: 'destructive', title: 'Could not delete entry', description: res.error });
      return;
    }
    logActivity({
      device: entry.device,
      category: 'maintenance',
      action: `Farm log deleted: ${farmLogSummary(entry)}`,
      detail: { farmLog: true, category: entry.category, amount: entry.amount, unit: entry.unit, note: entry.note },
    });
    void load();
  };

  // `entries` is already filtered by category (the filter runs in the database).
  // Older entries exist beyond what is loaded:
  const loadMore = entries.length < filteredTotal && (
    <div className="flex justify-center pt-3 pb-1">
      <Button variant="outline" size="sm" className="rounded-full border-slate-300" onClick={() => setLimit(l => l + PAGE_SIZE)} disabled={loading}>
        {loading ? 'Loading…' : 'Load more'}
      </Button>
    </div>
  );

  return (
    <Card className="shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group h-full flex flex-col">
      <div className="absolute inset-0 bg-muted/20" />

      <CardHeader className="pb-4 bg-muted/50 relative z-10 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
              <BookOpen className="h-6 w-6 text-primary" />
            </div>
            <div>
              <span className="text-xl font-bold text-foreground tracking-tight">Farm Log</span>
              <p className="text-xs text-muted-foreground mt-0.5 font-normal">Total logs: {formatAmount(total)}</p>
            </div>
          </CardTitle>
          <div className="flex items-center gap-2">
            {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon" className="h-9 w-9" aria-label="Filter by category">
                  <Filter className={cn('h-4 w-4', filter === 'all' ? 'text-muted-foreground' : 'text-primary fill-primary')} />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuRadioGroup value={filter} onValueChange={v => { setFilter(v as 'all' | FarmLogCategory); setLimit(PAGE_SIZE); }}>
                  <DropdownMenuRadioItem value="all">All categories</DropdownMenuRadioItem>
                  <DropdownMenuSeparator />
                  {FARM_LOG_CATEGORIES.map(c => (
                    <DropdownMenuRadioItem key={c.id} value={c.id}>{c.label}</DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
            <Button size="sm" className="gap-1.5 rounded-full px-4 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={openDialog} disabled={!deviceName}>
              <Plus className="h-4 w-4" /> Add
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="relative z-10 flex-1 flex flex-col min-h-0">
        {!deviceName || entries.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-center py-8 min-h-0">
            <div>
              <BookOpen className="h-12 w-12 mx-auto mb-3 text-slate-300" />
              <p className="text-sm text-slate-500">
                {!deviceName ? 'Select a device first.' : loading ? 'Loading…' : filter === 'all' ? 'Nothing logged yet.' : 'Nothing logged in this category yet.'}
              </p>
              {deviceName && filter !== 'all' && loadMore}
            </div>
          </div>
        ) : (
          // Absolute inner box so the list never adds to the card's height:
          // the grid (auto-rows-fr) sizes the card, the list scrolls inside it.
          <div className="relative flex-1 min-h-0">
            <div className="absolute inset-0 overflow-y-auto overscroll-contain pr-3">
              {/* Timeline: the rail is a pseudo-element of the list so it spans the full scroll height */}
              <ol className="relative py-1 before:content-[''] before:absolute before:left-[9px] before:top-3 before:bottom-3 before:w-0.5 before:rounded before:bg-gradient-to-b before:from-foreground before:to-border">
                {entries.map((e, i) => {
                  const cat = farmLogCategory(e.category);
                  return (
                    <li key={e.id} className="relative flex gap-2 pl-9 pb-5 last:pb-0">
                      <span aria-hidden="true" className={cn('absolute left-0 top-0.5 h-5 w-5 rounded-full border-[3px] bg-card', i < 3 ? 'border-foreground' : i < 5 ? 'border-foreground/40' : 'border-border')} />
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-muted-foreground tabular-nums" title={fullDate(e.logged_at)}>{whenLabel(e.logged_at)}</p>
                        <p className="mt-0.5 text-[15px] leading-snug text-foreground">
                          {farmLogSentence(e).map((part, k) => part.hl
                            ? <span key={k} className={cn('font-semibold underline decoration-2 underline-offset-[3px]', cat.color)}>{part.text}</span>
                            : part.text)}
                        </p>
                        {e.note && <p className="mt-1 text-[13px] text-foreground break-words">{e.note}</p>}
                        {e.created_by_name && <p className="mt-1 text-xs text-muted-foreground">by {e.created_by_name}</p>}
                      </div>
                      <Button variant="ghost" size="icon" className="h-8 w-8 shrink-0" aria-label="Delete entry" onClick={() => setDeleteTarget(e)}>
                        <Trash2 className="h-4 w-4 text-muted-foreground" />
                      </Button>
                    </li>
                  );
                })}
              </ol>
              {loadMore}
            </div>
          </div>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        {/* Dialog styling mirrors the EC Threshold Settings dialog in ECMonitorCard.tsx */}
        <DialogContent aria-describedby={undefined} className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold text-foreground">Add to Farm Log</DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            {/* Category, amount and unit share one row from sm up; on a phone the category sits above amount + unit */}
            <div className="grid grid-cols-[1fr_6rem] sm:grid-cols-[1fr_7rem_6rem] gap-3">
              <div className="space-y-2 col-span-2 sm:col-span-1">
                <Label htmlFor="farmlog-category" className="text-sm font-medium text-foreground">Category</Label>
                <Select value={category} onValueChange={v => chooseCategory(v as FarmLogCategory)}>
                  <SelectTrigger id="farmlog-category" className="border-border"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {FARM_LOG_CATEGORIES.map(c => <SelectItem key={c.id} value={c.id}>{c.label}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="farmlog-amount" className="text-sm font-medium text-foreground">Amount</Label>
                <Input id="farmlog-amount" type="number" inputMode="decimal" min="0" step="any" value={amountText} onChange={e => setAmountText(e.target.value)} className={FIELD_CLASS} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="farmlog-unit" className="text-sm font-medium text-foreground">Unit</Label>
                <Select value={unit} onValueChange={v => setUnit(v as FarmLogUnit)}>
                  <SelectTrigger id="farmlog-unit" className="border-border"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {farmLogCategory(category).units.map(u => <SelectItem key={u} value={u}>{u}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-2">
                <Label htmlFor="farmlog-date" className="text-sm font-medium text-foreground">Date</Label>
                <Input id="farmlog-date" type="date" max={maxWhen.slice(0, 10)} value={whenDate} onChange={e => setWhenDate(e.target.value)} className={FIELD_CLASS} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="farmlog-time" className="text-sm font-medium text-foreground">Time</Label>
                <Input id="farmlog-time" type="time" max={whenDate === maxWhen.slice(0, 10) ? maxWhen.slice(11) : undefined} value={whenTime} onChange={e => setWhenTime(e.target.value)} className={FIELD_CLASS} />
              </div>
            </div>

            <div className="space-y-2">
              <Label htmlFor="farmlog-note" className="text-sm font-medium text-foreground">Note</Label>
              <Textarea id="farmlog-note" rows={3} placeholder="Optional" value={note} maxLength={200} onChange={e => setNote(e.target.value)} className="min-h-[88px] resize-none text-sm border-border focus-visible:ring-primary/20" />
              {farmLogCategory(category).notes.length > 0 && (
                <div className="flex flex-wrap gap-2 pt-1">
                  {farmLogCategory(category).notes.map(n => (
                    <button
                      key={n}
                      type="button"
                      aria-pressed={note === n}
                      onClick={() => setNote(note === n ? '' : n)}
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs font-semibold transition-colors',
                        note === n ? 'border-emerald-600 bg-emerald-600 text-white' : 'border-slate-300 bg-white text-foreground hover:bg-muted',
                      )}
                    >
                      {n}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-3">
              <Button variant="outline" onClick={() => setOpen(false)} className="flex-1 border-slate-300">Cancel</Button>
              <Button
                onClick={handleSave}
                disabled={!valid || saving}
                className="flex-1 py-3 bg-emerald-600 hover:bg-emerald-700 text-white shadow-lg hover:shadow-xl transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {saving ? 'Saving…' : 'Save Entry'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={deleteTarget !== null} onOpenChange={o => { if (!o) setDeleteTarget(null); }}>
        {/* Same shell as the Add dialog: the base AlertDialog only rounds its corners from the sm breakpoint up */}
        <AlertDialogContent className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-lg font-semibold text-foreground">Delete this entry?</AlertDialogTitle>
            <AlertDialogDescription>
              {deleteTarget && `${farmLogCategory(deleteTarget.category).label}${deleteTarget.amount !== null ? `, ${formatAmount(deleteTarget.amount)} ${deleteTarget.unit}` : ''}, ${fullDate(deleteTarget.logged_at)}. This cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex gap-3">
            <AlertDialogCancel className="mt-0 flex-1 border-slate-300">Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="flex-1 bg-red-600 hover:bg-red-700 text-white">Delete</AlertDialogAction>
          </div>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};

export default FarmLogCard;
