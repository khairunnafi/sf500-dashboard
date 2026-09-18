import { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Paperclip, X, Loader2, BookOpen, CheckCircle2, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useCurrentUserProfile } from '@/hooks/useCurrentUserProfile';
import { supabase } from '@/lib/supabase';
import { useToast } from '@/hooks/use-toast';

type CaseStatus = 'open' | 'in_progress' | 'resolved' | 'closed';
type CasePriority = 'low' | 'medium' | 'high' | 'urgent';
type Tab = 'my-cases' | 'manage' | 'guide';

// Fire-and-forget from the client — a missed notification shouldn't block
// the UI action (assign/resolve/close/submit) that triggered it.
function notifyCase(caseId: string, event: 'created' | 'status_changed' | 'assigned') {
  supabase.functions.invoke('notify-case', { body: { case_id: caseId, event } }).catch(() => {});
}

interface Case {
  id: string;
  case_number: string;
  title: string;
  description: string;
  status: CaseStatus;
  priority: CasePriority;
  created_by: string;
  assigned_to: string | null;
  device: string | null;
  solution: string | null;
  created_at: string;
  updated_at: string;
}

interface CaseAttachment {
  id: string;
  case_id: string;
  file_name: string;
  file_path: string;
  file_size: number | null;
  mime_type: string | null;
  created_at: string;
}

const STATUS_META: Record<CaseStatus, { label: string; cls: string }> = {
  open:        { label: 'Open',        cls: 'bg-blue-100 text-blue-700' },
  in_progress: { label: 'In Progress', cls: 'bg-amber-100 text-amber-700' },
  resolved:    { label: 'Resolved',    cls: 'bg-emerald-100 text-emerald-700' },
  closed:      { label: 'Closed',      cls: 'bg-gray-100 text-gray-500' },
};

const PRIORITY_META: Record<CasePriority, { label: string; cls: string }> = {
  low:    { label: 'Low',    cls: 'bg-gray-100 text-gray-500' },
  medium: { label: 'Medium', cls: 'bg-blue-100 text-blue-700' },
  high:   { label: 'High',   cls: 'bg-amber-100 text-amber-700' },
  urgent: { label: 'Urgent', cls: 'bg-red-100 text-red-700' },
};

const EMPTY_FORM = { title: '', description: '', priority: 'medium' as CasePriority, device: 'none' };

// --- Priority keyword config — edit these lists to tune auto-suggestion ---
const PRIORITY_KEYWORDS: Record<'urgent' | 'high' | 'low', string[]> = {
  urgent: [
    'urgent', 'critical', 'emergency', 'down', 'not working', 'completely stopped',
    'total failure', 'system failure', 'offline', 'no power', 'dead',
  ],
  high: [
    'broken', 'error', 'fail', 'failed', 'failing', "can't", 'cannot', 'unable',
    'wrong reading', 'incorrect', 'malfunction', 'stuck', 'unresponsive',
    // dosing-related
    'dosing', 'dose', 'auto dose', 'auto-dose', 'auto dosing', 'dosing pump',
    'pump not dosing', 'no dose', 'overdose', 'underdose', 'dosing alarm',
    'ec not rising', 'ec alarm', 'nutrient',
  ],
  low: [
    'question', 'how to', 'how do', 'wondering', 'suggestion', 'feedback',
    'improve', 'feature request', 'when will', 'clarify', 'info', 'information',
  ],
};

function suggestPriority(title: string, description: string): CasePriority {
  const text = (title + ' ' + description).toLowerCase();
  for (const kw of PRIORITY_KEYWORDS.urgent) if (text.includes(kw)) return 'urgent';
  for (const kw of PRIORITY_KEYWORDS.high)   if (text.includes(kw)) return 'high';
  for (const kw of PRIORITY_KEYWORDS.low)    if (text.includes(kw)) return 'low';
  return 'medium';
}

const formatDate = (iso: string) => {
  const d = new Date(iso);
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) +
    ' · ' + d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true });
};

// ── Shared badge components (defined outside Helpdesk to keep identity stable) ──

const StatusBadge = ({ status }: { status: CaseStatus }) => (
  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${STATUS_META[status].cls}`}>
    {STATUS_META[status].label}
  </span>
);

const PriorityBadge = ({ priority }: { priority: CasePriority }) => (
  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-xs font-medium ${PRIORITY_META[priority].cls}`}>
    {PRIORITY_META[priority].label}
  </span>
);

// ── CaseTable (outside Helpdesk — stable identity prevents remount on re-render) ──

interface CaseTableProps {
  data: Case[];
  showCreator?: boolean;
  creatorMap: Record<string, string>;
  staffUserMap?: Record<string, string>;
  onRowClick: (c: Case) => void;
}

const CaseTable = ({ data, showCreator = false, creatorMap, staffUserMap = {}, onRowClick }: CaseTableProps) => (
  <div className="overflow-x-auto rounded-lg border border-border">
    <table className="w-full text-sm">
      <thead className="bg-muted/50">
        <tr>
          <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide whitespace-nowrap">
            Case No.
          </th>
          <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Subject
          </th>
          {showCreator && (
            <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide whitespace-nowrap">
              Raised By
            </th>
          )}
          {showCreator && (
            <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide whitespace-nowrap">
              Assigned To
            </th>
          )}
          <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Device
          </th>
          <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Priority
          </th>
          <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide">
            Status
          </th>
          <th className="text-left px-4 py-3 text-xs font-semibold text-muted-foreground uppercase tracking-wide whitespace-nowrap">
            Last Updated
          </th>
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {data.length === 0 ? (
          <tr>
            <td colSpan={showCreator ? 8 : 6} className="px-4 py-16 text-center">
              <FileText className="h-8 w-8 text-muted-foreground/30 mx-auto mb-2" />
              <p className="text-sm text-muted-foreground">No cases found</p>
            </td>
          </tr>
        ) : (
          data.map(c => (
            <tr
              key={c.id}
              onClick={() => onRowClick(c)}
              className="hover:bg-muted/30 cursor-pointer transition-colors"
            >
              <td className="px-4 py-3.5 font-mono text-xs text-muted-foreground whitespace-nowrap">
                {c.case_number}
              </td>
              <td className="px-4 py-3.5 font-medium text-foreground max-w-xs">
                <span className="line-clamp-1">{c.title}</span>
              </td>
              {showCreator && (
                <td className="px-4 py-3.5 text-sm text-muted-foreground whitespace-nowrap">
                  {creatorMap[c.created_by] ?? '—'}
                </td>
              )}
              {showCreator && (
                <td className="px-4 py-3.5 text-sm text-muted-foreground whitespace-nowrap">
                  {c.assigned_to ? (staffUserMap[c.assigned_to] ?? '—') : (
                    <span className="italic text-muted-foreground/60">Unassigned</span>
                  )}
                </td>
              )}
              <td className="px-4 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                {c.device ? c.device.replace(/_/g, '-').toUpperCase() : '—'}
              </td>
              <td className="px-4 py-3.5">
                <PriorityBadge priority={c.priority} />
              </td>
              <td className="px-4 py-3.5">
                <StatusBadge status={c.status} />
              </td>
              <td className="px-4 py-3.5 text-xs text-muted-foreground whitespace-nowrap">
                {formatDate(c.updated_at)}
              </td>
            </tr>
          ))
        )}
      </tbody>
    </table>
  </div>
);

// ── CaseDetailView (outside Helpdesk — stable identity prevents focus loss on typing) ──

interface StaffUser {
  user_id: string;
  name: string;
}

interface CaseDetailViewProps {
  c: Case;
  onBack: () => void;
  isStaff: boolean;
  currentUserId: string | null;
  canAssign: boolean;
  staffUsers: StaffUser[];
  staffUserMap: Record<string, string>;
  onAssign: (userId: string | null) => void;
  attachments: CaseAttachment[];
  loadingDetail: boolean;
  solutionText: string;
  onSolutionChange: (text: string) => void;
  submittingSolution: boolean;
  onSubmitSolution: () => void;
  acknowledging: boolean;
  onAcknowledge: () => void;
  onGetAttachmentUrl: (path: string) => void;
}

const CaseDetailView = ({
  c,
  onBack,
  isStaff,
  currentUserId,
  canAssign,
  staffUsers,
  staffUserMap,
  onAssign,
  attachments,
  loadingDetail,
  solutionText,
  onSolutionChange,
  submittingSolution,
  onSubmitSolution,
  acknowledging,
  onAcknowledge,
  onGetAttachmentUrl,
}: CaseDetailViewProps) => {
  const [isEditingSolution, setIsEditingSolution] = useState(false);

  // Reset edit mode whenever a different case is opened
  useEffect(() => {
    setIsEditingSolution(false);
  }, [c.id]);

  const canEditSolution = isStaff && c.status !== 'closed';

  const handleSaveSolution = () => {
    onSubmitSolution();
    setIsEditingSolution(false);
  };

  const handleCancelEdit = () => {
    onSolutionChange(c.solution ?? '');
    setIsEditingSolution(false);
  };

  return (
    <div>
      {/* Back + title */}
      <div className="mb-6">
        <button
          type="button"
          onClick={onBack}
          className="text-sm text-muted-foreground hover:text-foreground transition-colors inline-flex items-center gap-1 mb-4"
        >
          ← Back to list
        </button>
        <h2 className="text-xl font-semibold text-foreground mb-2">{c.title}</h2>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-mono text-xs text-muted-foreground">{c.case_number}</span>
          <StatusBadge status={c.status} />
          <PriorityBadge priority={c.priority} />
          {c.device && (
            <span className="text-xs text-muted-foreground bg-muted px-2 py-0.5 rounded">
              {c.device.replace(/_/g, '-').toUpperCase()}
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground mt-2">Opened {formatDate(c.created_at)}</p>
      </div>

      {/* Description */}
      <div className="rounded-lg border border-border bg-muted/30 p-4 mb-4">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Description</p>
        <p className="text-sm text-foreground whitespace-pre-wrap">{c.description}</p>
      </div>

      {/* Assigned To — visible to staff, editable by admin only */}
      {isStaff && (
        <div className="rounded-lg border border-border bg-muted/30 p-4 mb-4">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Assigned To</p>
          {canAssign ? (
            <Select value={c.assigned_to ?? ''} onValueChange={(v) => onAssign(v)}>
              <SelectTrigger className="text-sm h-9 w-64 bg-white border-slate-300">
                <SelectValue placeholder="Select assignee..." />
              </SelectTrigger>
              <SelectContent>
                {staffUsers.map(u => (
                  <SelectItem key={u.user_id} value={u.user_id}>{u.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-sm text-foreground">
              {c.assigned_to
                ? (staffUserMap[c.assigned_to] ?? 'Unknown')
                : <span className="text-muted-foreground italic">Unassigned</span>}
            </p>
          )}
        </div>
      )}

      {/* Attachments */}
      {loadingDetail ? (
        <div className="flex items-center justify-center py-6">
          <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
        </div>
      ) : attachments.length > 0 && (
        <div className="mb-4">
          <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Attachments</p>
          <div className="flex flex-wrap gap-2">
            {attachments.map(a => (
              <button
                key={a.id}
                onClick={() => onGetAttachmentUrl(a.file_path)}
                className="flex items-center gap-1.5 text-xs bg-background hover:bg-muted px-3 py-1.5 rounded-lg border border-border transition-colors text-muted-foreground"
              >
                <Paperclip className="h-3 w-3" />
                <span className="max-w-40 truncate">{a.file_name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Solution — single box, inline edit for staff */}
      <div className="rounded-lg border border-border bg-muted/30 p-4 mb-4">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wide mb-2">Solution</p>

        {isEditingSolution ? (
          <>
            <Textarea
              value={solutionText}
              onChange={e => onSolutionChange(e.target.value)}
              placeholder="Describe the resolution steps or fix..."
              rows={4}
              className="resize-none text-sm bg-white border-slate-300"
            />
            <div className="flex justify-end gap-2 mt-3">
              <Button
                variant="outline"
                size="sm"
                onClick={handleCancelEdit}
                disabled={submittingSolution}
                className="w-24 border-slate-300 bg-white"
              >
                Cancel
              </Button>
              <Button
                size="sm"
                onClick={handleSaveSolution}
                disabled={submittingSolution || !solutionText.trim()}
                className="w-24 bg-emerald-600 hover:bg-emerald-700 text-white"
              >
                {submittingSolution && <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" />}
                Save
              </Button>
            </div>
          </>
        ) : (
          <>
            {c.solution ? (
              <p className="text-sm text-foreground whitespace-pre-wrap">{c.solution}</p>
            ) : (
              <p className="text-sm text-muted-foreground italic">
                {canEditSolution
                  ? 'No solution provided yet.'
                  : 'Our support team is reviewing your case.'}
              </p>
            )}
            {canEditSolution && (
              <div className="flex justify-end mt-3">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => { onSolutionChange(c.solution ?? ''); setIsEditingSolution(true); }}
                  className="border-slate-300 bg-white"
                >
                  {c.solution ? 'Edit' : 'Add Solution'}
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* Creator: acknowledge when resolved — gated on ownership, not role,
          so a staff member's own case (e.g. one they filed themselves) can
          still be closed by them, not just by non-staff customers. */}
      {c.created_by === currentUserId && c.status === 'resolved' && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 mb-4 flex items-center justify-between gap-4">
          <div>
            <p className="text-sm font-semibold text-emerald-800">Case Resolved</p>
            <p className="text-xs text-emerald-600 mt-0.5">
              Please review the solution and acknowledge to close this case.
            </p>
          </div>
          <Button
            size="sm"
            onClick={onAcknowledge}
            disabled={acknowledging}
            className="bg-emerald-600 hover:bg-emerald-700 text-white shrink-0"
          >
            {acknowledging
              ? <Loader2 className="h-3.5 w-3.5 mr-2 animate-spin" />
              : <CheckCircle2 className="h-3.5 w-3.5 mr-2" />}
            Acknowledge & Close
          </Button>
        </div>
      )}

      {/* Closed state */}
      {c.status === 'closed' && (
        <div className="rounded-lg bg-muted/50 border border-border p-3 text-center">
          <p className="text-sm text-muted-foreground">This case has been closed.</p>
        </div>
      )}
    </div>
  );
};

// ── Main page ─────────────────────────────────────────────────────────────────

const Helpdesk = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  const { data: userProfile } = useCurrentUserProfile();
  const isStaff = userProfile?.role === 'admin' || userProfile?.role === 'technical';

  const [activeTab, setActiveTab] = useState<Tab>('my-cases');
  const [cases, setCases] = useState<Case[]>([]);
  const [allCases, setAllCases] = useState<Case[]>([]);
  const [creatorMap, setCreatorMap] = useState<Record<string, string>>({});
  const [loadingCases, setLoadingCases] = useState(true);
  const [selectedCase, setSelectedCase] = useState<Case | null>(null);
  const [attachments, setAttachments] = useState<CaseAttachment[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [staffUsers, setStaffUsers] = useState<StaffUser[]>([]);

  const [solutionText, setSolutionText] = useState('');
  const [submittingSolution, setSubmittingSolution] = useState(false);
  const [acknowledging, setAcknowledging] = useState(false);

  const [openCaseDialog, setOpenCaseDialog] = useState(false);
  const [form, setForm] = useState(EMPTY_FORM);
  const [formFiles, setFormFiles] = useState<File[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const formFileRef = useRef<HTMLInputElement>(null);

  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [userDevices, setUserDevices] = useState<string[]>([]);

  useEffect(() => {
    if (!userProfile) return;
    loadMyCases();
    if (isStaff) { loadAllCases(); loadStaffUsers(); }
    if (userProfile.device) {
      setUserDevices(Array.isArray(userProfile.device) ? userProfile.device : []);
    }
  }, [userProfile]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMyCases = async () => {
    setLoadingCases(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return;
      const { data, error } = await supabase
        .from('cases')
        .select('*')
        .eq('created_by', user.id)
        .order('updated_at', { ascending: false });
      if (error) throw error;
      setCases(data ?? []);
    } catch {
      toast({ title: 'Error', description: 'Failed to load cases', variant: 'destructive' });
    } finally {
      setLoadingCases(false);
    }
  };

  const loadAllCases = async () => {
    try {
      const { data, error } = await supabase
        .from('cases')
        .select('*')
        .order('updated_at', { ascending: false });
      if (error) throw error;
      setAllCases(data ?? []);

      const ids = [...new Set((data ?? []).map((c: Case) => c.created_by))];
      if (ids.length > 0) {
        const { data: profiles } = await supabase
          .from('user_profiles')
          .select('user_id, name')
          .in('user_id', ids);
        const map: Record<string, string> = {};
        (profiles ?? []).forEach((p: { user_id: string; name: string }) => { map[p.user_id] = p.name; });
        setCreatorMap(map);
      }
    } catch { /* non-critical */ }
  };

  const loadStaffUsers = async () => {
    try {
      const { data } = await supabase
        .from('user_profiles')
        .select('user_id, name')
        .in('role', ['admin', 'technical'])
        .order('name');
      setStaffUsers(data ?? []);
    } catch { /* non-critical */ }
  };

  const handleAssign = async (userId: string | null) => {
    if (!selectedCase) return;
    try {
      const { error } = await supabase
        .from('cases')
        .update({ assigned_to: userId })
        .eq('id', selectedCase.id);
      if (error) throw error;
      const updated = { ...selectedCase, assigned_to: userId };
      setSelectedCase(updated);
      const upd = (arr: Case[]) => arr.map(c => c.id === selectedCase.id ? updated : c);
      setCases(upd);
      setAllCases(upd);
      toast({ title: userId ? 'Case assigned' : 'Assignment removed', description: userId ? 'Case has been assigned.' : 'Assignment has been cleared.' });
      if (userId) {
        notifyCase(selectedCase.id, 'assigned');
      }
    } catch {
      toast({ title: 'Error', description: 'Failed to update assignment.', variant: 'destructive' });
    }
  };

  const openCaseDetail = async (c: Case) => {
    let activeCase = { ...c };

    // Auto: open → in_progress when staff views
    if (isStaff && c.status === 'open') {
      const { error } = await supabase
        .from('cases')
        .update({ status: 'in_progress' })
        .eq('id', c.id);
      if (!error) {
        activeCase = { ...activeCase, status: 'in_progress' };
        const upd = (arr: Case[]) =>
          arr.map(x => x.id === c.id ? { ...x, status: 'in_progress' as CaseStatus } : x);
        setCases(upd);
        setAllCases(upd);
      }
    }

    setSelectedCase(activeCase);
    setSolutionText(activeCase.solution ?? '');
    setAttachments([]);
    setLoadingDetail(true);

    try {
      const { data } = await supabase
        .from('case_attachments')
        .select('*')
        .eq('case_id', c.id)
        .order('created_at', { ascending: true });
      setAttachments(data ?? []);
    } catch { /* non-critical */ } finally {
      setLoadingDetail(false);
    }
  };

  const handleSubmitCase = async () => {
    if (!form.title.trim() || !form.description.trim()) {
      toast({ title: 'Required', description: 'Title and description are required', variant: 'destructive' });
      return;
    }
    setSubmitting(true);
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) throw new Error('Not authenticated');
      const device = form.device !== 'none'
        ? form.device
        : (userDevices.length === 1 ? userDevices[0] : null);
      const { data: newCase, error } = await supabase
        .from('cases')
        .insert({
          title: form.title.trim(),
          description: form.description.trim(),
          priority: form.priority,
          device,
          created_by: user.id,
        })
        .select()
        .single();
      if (error) throw error;

      if (formFiles.length > 0) await uploadFiles(formFiles, newCase.id, user.id);

      notifyCase(newCase.id, 'created');

      toast({ title: 'Case submitted', description: `${newCase.case_number} has been opened` });
      setForm(EMPTY_FORM);
      setFormFiles([]);
      setOpenCaseDialog(false);
      await loadMyCases();
      if (isStaff) await loadAllCases();
    } catch {
      toast({ title: 'Error', description: 'Failed to submit case.', variant: 'destructive' });
    } finally {
      setSubmitting(false);
    }
  };

  const uploadFiles = async (files: File[], caseId: string, userId: string) => {
    for (const file of files) {
      const path = `${userId}/${caseId}/${Date.now()}-${file.name}`;
      const { error: upErr } = await supabase.storage.from('case-attachments').upload(path, file);
      if (upErr) continue;
      await supabase.from('case_attachments').insert({
        case_id: caseId,
        file_name: file.name,
        file_path: path,
        file_size: file.size,
        mime_type: file.type,
        uploaded_by: userId,
      });
    }
  };

  const handleSubmitSolution = async () => {
    if (!selectedCase || !solutionText.trim()) return;
    setSubmittingSolution(true);
    try {
      const previousStatus = selectedCase.status;
      const newStatus: CaseStatus = selectedCase.status === 'closed' ? 'closed' : 'resolved';
      const { error } = await supabase
        .from('cases')
        .update({ solution: solutionText.trim(), status: newStatus })
        .eq('id', selectedCase.id);
      if (error) throw error;

      const updated = { ...selectedCase, solution: solutionText.trim(), status: newStatus };
      setSelectedCase(updated);
      const upd = (arr: Case[]) => arr.map(c => c.id === selectedCase.id ? updated : c);
      setCases(upd);
      setAllCases(upd);
      toast({ title: newStatus === 'resolved' ? 'Case resolved' : 'Solution updated', description: newStatus === 'resolved' ? 'Case marked as resolved.' : 'Solution has been saved.' });

      // Only notify on an actual transition, not re-saving the solution text
      // on an already-resolved case (newStatus recomputes to 'resolved' every
      // save regardless of whether it changed).
      if (previousStatus !== newStatus) {
        notifyCase(selectedCase.id, 'status_changed');
      }
    } catch {
      toast({ title: 'Error', description: 'Failed to update solution.', variant: 'destructive' });
    } finally {
      setSubmittingSolution(false);
    }
  };

  const handleAcknowledge = async () => {
    if (!selectedCase || acknowledging) return;
    setAcknowledging(true);
    try {
      const { error } = await supabase
        .from('cases')
        .update({ status: 'closed' })
        .eq('id', selectedCase.id);
      if (error) throw error;

      const updated = { ...selectedCase, status: 'closed' as CaseStatus };
      setSelectedCase(updated);
      const upd = (arr: Case[]) => arr.map(c => c.id === selectedCase.id ? updated : c);
      setCases(upd);
      setAllCases(upd);
      toast({ title: 'Case closed', description: 'Thank you for your feedback' });

      notifyCase(selectedCase.id, 'status_changed');
    } catch {
      toast({ title: 'Error', description: 'Failed to close case.', variant: 'destructive' });
    } finally {
      setAcknowledging(false);
    }
  };

  const getAttachmentUrl = async (path: string) => {
    const { data } = await supabase.storage.from('case-attachments').createSignedUrl(path, 300);
    if (data?.signedUrl) window.open(data.signedUrl, '_blank');
  };

  const filteredAllCases = allCases.filter(c =>
    statusFilter === 'all' || c.status === statusFilter
  );

  const staffUserMap = Object.fromEntries(staffUsers.map(u => [u.user_id, u.name]));
  const canAssign = userProfile?.role === 'admin';

  const tabs: { id: Tab; label: string }[] = [
    { id: 'my-cases', label: 'My Cases' },
    ...(isStaff ? [{ id: 'manage' as Tab, label: 'Manage Cases' }] : []),
    { id: 'guide', label: 'Guide' },
  ];

  return (
    <div className="min-h-screen p-4 sm:p-6 font-sans bg-gradient-to-br from-slate-100 to-slate-200">
      <div className="max-w-7xl mx-auto">

        {/* Page header */}
        <div className="mb-6 space-y-4">
          <button
            type="button"
            onClick={() => navigate(-1)}
            className="text-sm text-foreground hover:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center gap-2"
          >
            ← Back
          </button>
          <div className="text-center">
            <h1 className="text-4xl font-bold text-foreground">Help & Support</h1>
          </div>
        </div>

        {/* Main card */}
        <div className="bg-white/90 backdrop-blur-sm rounded-2xl shadow-lg border border-slate-200 overflow-hidden">

          {/* Tab bar + Open Case button */}
          <div className="flex items-center justify-between border-b border-border pr-4">
            <div className="flex">
              {tabs.map(tab => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => { setActiveTab(tab.id); setSelectedCase(null); }}
                  className={`px-6 py-4 text-sm font-medium transition-colors border-b-2 -mb-px
                    ${activeTab === tab.id
                      ? 'border-primary text-primary'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                    }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <Button size="sm" className="gap-1.5" onClick={() => setOpenCaseDialog(true)}>
              <Plus className="h-4 w-4" /> Open Case
            </Button>
          </div>

          {/* Tab content */}
          <div className="p-6">

            {/* My Cases */}
            {activeTab === 'my-cases' && (
              selectedCase ? (
                <CaseDetailView
                  c={selectedCase}
                  onBack={() => setSelectedCase(null)}
                  isStaff={isStaff}
                  currentUserId={userProfile?.id ?? null}
                  canAssign={canAssign}
                  staffUsers={staffUsers}
                  staffUserMap={staffUserMap}
                  onAssign={handleAssign}
                  attachments={attachments}
                  loadingDetail={loadingDetail}
                  solutionText={solutionText}
                  onSolutionChange={setSolutionText}
                  submittingSolution={submittingSolution}
                  acknowledging={acknowledging}
                  onSubmitSolution={handleSubmitSolution}
                  onAcknowledge={handleAcknowledge}
                  onGetAttachmentUrl={getAttachmentUrl}
                />
              ) : loadingCases ? (
                <div className="flex items-center justify-center py-16">
                  <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
                </div>
              ) : (
                <CaseTable
                  data={cases}
                  creatorMap={creatorMap}
                  onRowClick={openCaseDetail}
                />
              )
            )}

            {/* Manage Cases — staff only */}
            {activeTab === 'manage' && isStaff && (
              selectedCase ? (
                <CaseDetailView
                  c={selectedCase}
                  onBack={() => setSelectedCase(null)}
                  isStaff={isStaff}
                  currentUserId={userProfile?.id ?? null}
                  canAssign={canAssign}
                  staffUsers={staffUsers}
                  staffUserMap={staffUserMap}
                  onAssign={handleAssign}
                  attachments={attachments}
                  loadingDetail={loadingDetail}
                  solutionText={solutionText}
                  onSolutionChange={setSolutionText}
                  submittingSolution={submittingSolution}
                  acknowledging={acknowledging}
                  onSubmitSolution={handleSubmitSolution}
                  onAcknowledge={handleAcknowledge}
                  onGetAttachmentUrl={getAttachmentUrl}
                />
              ) : (
                <div className="space-y-4">
                  <div className="flex items-center gap-3">
                    <Select value={statusFilter} onValueChange={setStatusFilter}>
                      <SelectTrigger className="w-44">
                        <SelectValue placeholder="All statuses" />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="all">All statuses</SelectItem>
                        <SelectItem value="open">Open</SelectItem>
                        <SelectItem value="in_progress">In Progress</SelectItem>
                        <SelectItem value="resolved">Resolved</SelectItem>
                        <SelectItem value="closed">Closed</SelectItem>
                      </SelectContent>
                    </Select>
                    <span className="text-xs text-muted-foreground">
                      {filteredAllCases.length} case{filteredAllCases.length !== 1 ? 's' : ''}
                    </span>
                  </div>
                  <CaseTable
                    data={filteredAllCases}
                    showCreator
                    creatorMap={creatorMap}
                    staffUserMap={staffUserMap}
                    onRowClick={openCaseDetail}
                  />
                </div>
              )
            )}

            {/* Guide */}
            {activeTab === 'guide' && (
              <div className="text-center py-20">
                <BookOpen className="h-12 w-12 text-muted-foreground/30 mx-auto mb-4" />
                <h2 className="text-lg font-semibold text-foreground mb-2">Guide</h2>
                <p className="text-sm text-muted-foreground">Coming soon</p>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Open Case dialog */}
      <Dialog
        open={openCaseDialog}
        onOpenChange={(open) => {
          setOpenCaseDialog(open);
          if (!open) { setForm(EMPTY_FORM); setFormFiles([]); }
        }}
      >
        <DialogContent className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold">Open a Case</DialogTitle>
            <DialogDescription>Submit a support request to the REDtone team.</DialogDescription>
          </DialogHeader>

          <div className="space-y-4 mt-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">Title *</label>
              <Input
                value={form.title}
                onChange={e => setForm(f => {
                  const next = { ...f, title: e.target.value };
                  next.priority = suggestPriority(e.target.value, f.description);
                  return next;
                })}
                placeholder="Brief summary of your issue"
                maxLength={120}
                className="text-sm py-2.5 border border-slate-300"
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-sm font-medium text-foreground">Description *</label>
              <Textarea
                value={form.description}
                onChange={e => setForm(f => {
                  const next = { ...f, description: e.target.value };
                  next.priority = suggestPriority(f.title, e.target.value);
                  return next;
                })}
                placeholder="Describe the issue in detail"
                rows={4}
                className="resize-none text-sm border border-slate-300"
              />
            </div>

            <div className={`grid gap-4 ${userDevices.length > 1 ? 'grid-cols-2' : 'grid-cols-1'}`}>
              <div className="space-y-1.5">
                <label className="text-sm font-medium text-foreground">Priority</label>
                <div className="flex h-10 w-full items-center rounded-md border border-slate-300 bg-background px-3 text-sm text-foreground capitalize">
                  {form.priority}
                </div>
              </div>
              {userDevices.length > 1 && (
                <div className="space-y-1.5">
                  <label className="text-sm font-medium text-foreground">Device</label>
                  <Select
                    value={form.device}
                    onValueChange={v => setForm(f => ({ ...f, device: v }))}
                  >
                    <SelectTrigger className="border border-slate-300"><SelectValue placeholder="None" /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="none">None</SelectItem>
                      {userDevices.map(d => (
                        <SelectItem key={d} value={d}>
                          {d.replace(/_/g, '-').toUpperCase()}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="space-y-2">
              <label className="block text-sm font-medium text-foreground">Attachment</label>
              {formFiles.length > 0 ? (
                <div className="flex items-center gap-2 p-2.5 bg-muted/50 rounded-lg border border-border">
                  <Paperclip className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                  <span className="text-xs text-foreground flex-1 truncate">{formFiles[0].name}</span>
                  <span className="text-xs text-muted-foreground">
                    {(formFiles[0].size / 1024 / 1024).toFixed(1)} MB
                  </span>
                  <button onClick={() => setFormFiles([])}>
                    <X className="h-3.5 w-3.5 text-muted-foreground hover:text-foreground" />
                  </button>
                </div>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  className="border-slate-300"
                  onClick={() => formFileRef.current?.click()}
                >
                  <Paperclip className="h-3.5 w-3.5 mr-1.5" /> Attach file
                </Button>
              )}
              <input
                ref={formFileRef}
                type="file"
                className="hidden"
                accept="image/*,application/pdf,.doc,.docx,.txt"
                onChange={e => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  if (file.size > 5 * 1024 * 1024) {
                    toast({ title: 'File too large', description: 'Maximum file size is 5 MB', variant: 'destructive' });
                    return;
                  }
                  setFormFiles([file]);
                  e.target.value = '';
                }}
              />
              <p className="text-xs text-muted-foreground">Images, PDFs, documents — max 5 MB</p>
            </div>

            <div className="flex gap-3 pt-1">
              <Button
                variant="outline"
                className="flex-1 border-slate-300"
                onClick={() => { setOpenCaseDialog(false); setForm(EMPTY_FORM); setFormFiles([]); }}
              >
                Cancel
              </Button>
              <Button
                className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                onClick={handleSubmitCase}
                disabled={submitting || !form.title.trim() || !form.description.trim()}
              >
                {submitting
                  ? <><Loader2 className="h-4 w-4 mr-2 animate-spin" />Submitting...</>
                  : 'Submit Case'}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
};

export default Helpdesk;
