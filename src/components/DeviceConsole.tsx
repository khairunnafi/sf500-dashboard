import { useRef, useEffect, useState } from 'react';
import { Terminal, ClipboardCopy, Trash2, ChevronsDown } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';

interface DeviceConsoleProps {
  lines: string[];
  deviceName: string | null;
  role: string | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const DeviceConsole = ({ lines, deviceName, role, open, onOpenChange }: DeviceConsoleProps) => {
  const [autoScroll, setAutoScroll] = useState(true);
  const [cutoff, setCutoff] = useState(0);
  const bottomRef = useRef<HTMLDivElement>(null);
  // Whatever opened this dialog (e.g. a DropdownMenuItem) may still be
  // returning focus to its own trigger for a moment after we open — that
  // focus-return looks identical to a real "focus moved outside" dismiss.
  // Ignore outside-focus/interaction for a short grace period after opening.
  const justOpenedRef = useRef(false);

  const displayLines = lines.slice(cutoff);

  // Reset cutoff when device changes (lines resets to [])
  useEffect(() => {
    if (lines.length === 0) setCutoff(0);
  }, [lines.length]);

  useEffect(() => {
    if (!open) return;
    justOpenedRef.current = true;
    const timer = setTimeout(() => {
      justOpenedRef.current = false;
    }, 300);
    return () => clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    if (autoScroll && bottomRef.current) {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' });
    }
  }, [displayLines.length, autoScroll]);

  if (role !== 'admin' && role !== 'technical') return null;

  const deviceLabel = deviceName
    ? deviceName.replace(/_/g, '-').toUpperCase()
    : 'No Device';

  return (
    <Dialog modal={false} open={open} onOpenChange={onOpenChange}>
      <DialogContent
        onInteractOutside={(e) => {
          if (justOpenedRef.current) e.preventDefault();
        }}
        onFocusOutside={(e) => {
          if (justOpenedRef.current) e.preventDefault();
        }}
        className="max-w-xl w-full !bg-black/60 backdrop-blur-md !border-white/10 !rounded-2xl text-white [&>button]:text-white/60 [&>button]:hover:text-white">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-white">
            <Terminal className="h-4 w-4 text-white/60 shrink-0" />
            <span>Device Console</span>
            <Badge className="bg-white/10 text-white/80 border-white/15 font-mono text-xs">
              {deviceLabel}
            </Badge>
            <span className="ml-auto text-xs text-white/40 font-normal font-mono pr-6">
              {displayLines.length} lines
            </span>
          </DialogTitle>
          <DialogDescription className="sr-only">Live serial log output from the device.</DialogDescription>
        </DialogHeader>

        {/* Toolbar */}
        <div className="flex items-center gap-1 -mt-1">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setAutoScroll(v => !v)}
            className={`h-7 px-2 text-xs gap-1 rounded-md transition-colors ${
              autoScroll
                ? 'text-emerald-400 hover:bg-white/10'
                : 'text-white/40 hover:bg-white/10'
            }`}
            title="Toggle auto-scroll"
          >
            <ChevronsDown className="h-3.5 w-3.5" />
            Auto-scroll
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => navigator.clipboard.writeText(displayLines.join('\n'))}
            className="h-7 px-2 text-xs gap-1 text-white/40 hover:bg-white/10 hover:text-white/70 rounded-md transition-colors"
            title="Copy all"
          >
            <ClipboardCopy className="h-3.5 w-3.5" />
            Copy all
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setCutoff(lines.length)}
            className="h-7 px-2 text-xs gap-1 text-white/40 hover:bg-white/10 hover:text-white/70 rounded-md transition-colors"
            title="Clear"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Clear
          </Button>
        </div>

        {/* Terminal body */}
        <div className="h-96 overflow-y-auto rounded-xl bg-black/50 border border-white/5 p-4 font-mono text-xs leading-relaxed">
          {displayLines.length === 0 ? (
            <p className="text-white/25 text-center mt-36 select-none">
              Waiting for device output...
            </p>
          ) : (
            displayLines.map((line, i) => (
              <p key={i} className="text-white whitespace-pre-wrap break-all">
                {line}
              </p>
            ))
          )}
          <div ref={bottomRef} />
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default DeviceConsole;
