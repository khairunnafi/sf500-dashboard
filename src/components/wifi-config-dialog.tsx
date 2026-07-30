import { Wifi, WifiOff } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';

interface WifiInfo {
  ssid: string;
  rssi: number;
  ip?: string;
}

interface WifiConfigDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  wifiInfo: WifiInfo | null;
  onForget: () => void;
  onPortal: () => void;
}

function signalLabel(rssi: number): { text: string; color: string } {
  if (rssi >= -50) return { text: 'Excellent', color: 'text-emerald-500' };
  if (rssi >= -65) return { text: 'Good', color: 'text-green-500' };
  if (rssi >= -75) return { text: 'Fair', color: 'text-amber-500' };
  return { text: 'Weak', color: 'text-red-500' };
}

const WifiConfigDialog = ({ open, onOpenChange, wifiInfo, onForget, onPortal }: WifiConfigDialogProps) => {
  const signal = wifiInfo ? signalLabel(wifiInfo.rssi) : null;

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
            WiFi Configuration
          </DialogTitle>
          <DialogDescription className="text-sm text-muted-foreground font-sans">
            View signal strength or reset this device's saved WiFi network.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {wifiInfo ? (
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

          {wifiInfo && (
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
