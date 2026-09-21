import { Wifi, WifiOff, SignalHigh } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import type { CellularInfo } from '@/hooks/useMQTTSensorData';

interface WifiInfo {
  ssid: string;
  rssi: number;
  ip?: string;
}

interface WifiConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wifiInfo: WifiInfo | null;
  cellularInfo?: CellularInfo | null;
  onForget: () => void;
  onPortal: () => void;
}

type SignalTier = { text: string; color: string };

function tierFor(value: number, tiers: Array<[min: number, tier: SignalTier]>, fallback: SignalTier): SignalTier {
  const hit = tiers.find(([min]) => value >= min);
  return hit ? hit[1] : fallback;
}

const WEAK: SignalTier = { text: 'Weak', color: 'text-red-500' };

function signalLabel(rssi: number): SignalTier {
  return tierFor(rssi, [
    [-50, { text: 'Excellent', color: 'text-emerald-500' }],
    [-65, { text: 'Good', color: 'text-green-500' }],
    [-75, { text: 'Fair', color: 'text-amber-500' }],
  ], WEAK);
}

// CSQ scale (0-31, 99 = unknown) per 3GPP TS 27.007
function cellularSignalLabel(csq: number): SignalTier {
  if (csq === 99) return { text: 'Unknown', color: 'text-muted-foreground' };
  return tierFor(csq, [
    [20, { text: 'Excellent', color: 'text-emerald-500' }],
    [15, { text: 'Good', color: 'text-green-500' }],
    [10, { text: 'Fair', color: 'text-amber-500' }],
  ], WEAK);
}

const WifiConfigDialog = ({ open, onOpenChange, wifiInfo, cellularInfo = null, onForget, onPortal }: WifiConfigDialogProps) => {
  const isOnCellular = Boolean(cellularInfo?.active);
  const signal = wifiInfo ? signalLabel(wifiInfo.rssi) : null;
  const cellSignal = cellularInfo?.signal !== undefined ? cellularSignalLabel(cellularInfo.signal) : null;

  const handleForget = () => {
    onForget();
    onPortal();
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xs rounded-2xl p-6">
        <DialogHeader className="mb-2">
          <DialogTitle className="text-lg font-semibold text-foreground font-sans">
            {isOnCellular ? 'Connectivity' : 'WiFi Configuration'}
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground font-sans">
            {isOnCellular
              ? "This device is connected over its cellular (4G) fallback."
              : "View signal strength or reset this device's saved WiFi network."}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {isOnCellular ? (
            <div className="rounded-xl bg-gray-50 border border-gray-300 p-4 space-y-2">
              <div className="flex items-center gap-2">
                <SignalHigh className="h-4 w-4 text-emerald-500 shrink-0" />
                <span className="font-medium text-sm font-sans truncate">Cellular (4G)</span>
              </div>
              <div className="text-xs text-muted-foreground space-y-1 pl-6 font-sans">
                {cellSignal && (
                  <div>
                    Signal: <span className={cellSignal.color}>{cellSignal.text}</span>
                  </div>
                )}
                {cellularInfo?.apn && <div>APN: {cellularInfo.apn}</div>}
              </div>
            </div>
          ) : wifiInfo ? (
            <div className="rounded-xl bg-gray-50 border border-gray-300 p-4 space-y-2">
              <div className="flex items-center gap-2">
                <Wifi className="h-4 w-4 text-emerald-500 shrink-0" />
                <span className="font-medium text-sm font-sans truncate">{wifiInfo.ssid}</span>
              </div>
              <div className="text-xs text-muted-foreground space-y-1 pl-6 font-sans">
                <div>
                  Signal:{' '}
                  <span className={signal?.color}>
                    {signal?.text} ({wifiInfo.rssi} dBm)
                  </span>
                </div>
                {wifiInfo.ip && <div>IP: {wifiInfo.ip}</div>}
              </div>
            </div>
          ) : (
            <div className="rounded-xl bg-gray-50 border border-gray-300 p-4 flex items-center gap-3">
              <WifiOff className="h-4 w-4 text-red-500 shrink-0" />
              <span className="text-sm text-muted-foreground font-sans">Not connected</span>
            </div>
          )}

          {(wifiInfo || isOnCellular) && (
            <Button
              variant="destructive"
              className="w-full rounded-xl text-sm font-sans h-9"
              onClick={handleForget}
            >
              Forget
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default WifiConfigDialog;
