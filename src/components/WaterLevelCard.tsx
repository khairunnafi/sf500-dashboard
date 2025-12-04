import { useState, useEffect } from 'react';
import { Waves, AlertTriangle, Settings, Loader2 } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useToast } from '@/hooks/use-toast';
import { logActivity } from '@/components/ActivityCard';
import { SensorDataHistory } from '@/hooks/useMQTTSensorData';

interface WaterLevelCardProps {
  tankHeightMm?: number; // maximum tank height in mm
  lowThreshold?: number; // percentage below which level is considered low
  onTankHeightChange?: (newHeight: number) => void; // callback for height changes
  sensorData?: SensorDataHistory[] | null;
  loading?: boolean;
  error?: string | null;
  isConnected?: boolean;
}

const WaterLevelCard = ({ 
  tankHeightMm = 320, 
  lowThreshold = 20, 
  onTankHeightChange,
  sensorData,
  loading = false,
  error = null,
  isConnected = false
}: WaterLevelCardProps) => {
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [heightInput, setHeightInput] = useState(tankHeightMm.toString());
  const { toast } = useToast();
  
  // Refetch function for error state
  const refetch = () => {
    window.location.reload(); // Simple refresh for now
  };
  
  // Get current water level (latest reading only - no history processing)
  const latestReadingHeight = sensorData && sensorData.length > 0 ? sensorData[0].waterlevel : null;
  
  // Debug: Log when water level changes
  useEffect(() => {
    if (sensorData && sensorData.length > 0) {
      console.log(`💧 WaterLevelCard - Current Water Level: ${latestReadingHeight} mmH₂O (from sensorData[0].waterlevel)`);
    }
  }, [latestReadingHeight, sensorData]);
  
  // Calculate level percentage from latest reading
  const level = latestReadingHeight !== null && tankHeightMm
    ? Number(((latestReadingHeight / tankHeightMm) * 100).toFixed(1))
    : 0;
  const waterLevelMm = latestReadingHeight;

  const isLow = level < lowThreshold;
  const isCritical = level < 10;
  
  // Calculate actual water height in mm
  const currentWaterHeight = Math.round((level / 100) * tankHeightMm);
  
  const getStatusColor = () => {
    if (isCritical) return 'destructive';
    if (isLow) return 'warning';
    return 'success';
  };

  const getStatusLabel = () => {
    if (isCritical) return 'Critical';
    if (isLow) return 'Low';
    return 'Normal';
  };

  const handleSaveTankHeight = () => {
    const newHeight = parseFloat(heightInput);
    
    // Validation
    if (isNaN(newHeight) || newHeight <= 0) {
      toast({
        title: "Invalid input",
        description: "Please enter a valid positive number for tank height.",
        variant: "destructive",
      });
      return;
    }

    if (newHeight < 100 || newHeight > 2000) {
      toast({
        title: "Out of range",
        description: "Tank height must be between 100mm and 2000mm for safety.",
        variant: "destructive",
      });
      return;
    }

    onTankHeightChange?.(newHeight);
    logActivity('tank_max', `Tank max height updated to ${newHeight}mm`, {
      height: newHeight
    });
    setIsDialogOpen(false);
    toast({
      title: "Tank height updated",
      description: `Maximum tank height set to ${newHeight}mm`,
    });
  };

  const handleDialogOpenChange = (open: boolean) => {
    setIsDialogOpen(open);
    if (open) {
      // Reset input when opening
      setHeightInput(tankHeightMm.toString());
    }
  };

  // Show loading state
  if (loading) {
    return (
      <Card className="shadow border border-gray-300 bg-card backdrop-blur-sm rounded-2xl overflow-hidden">
        <CardHeader className="pb-6 bg-muted/50">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
                <Waves className="h-6 w-6 text-primary" />
              </div>
              <span className="text-lg font-semibold text-foreground">Water Level</span>
            </CardTitle>
            <div className="flex items-center gap-2">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-12">
          <div className="text-center">
            <Loader2 className="h-8 w-8 animate-spin text-muted-foreground mx-auto mb-4" />
            <p className="text-muted-foreground">Loading water level data from sensors...</p>
          </div>
        </CardContent>
      </Card>
    );
  }

  // Show error state
  if (error) {
    return (
      <Card className="shadow border border-destructive/20 bg-card backdrop-blur-sm rounded-2xl overflow-hidden">
        <CardHeader className="pb-6 bg-destructive/5 border-b border-destructive/20">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <div className="p-3 bg-destructive/10 rounded-xl border border-destructive/20 shadow-lg">
                <AlertTriangle className="h-6 w-6 text-destructive" />
              </div>
              <span className="text-lg font-semibold text-foreground">Water Level</span>
            </CardTitle>
          </div>
        </CardHeader>
        <CardContent className="flex items-center justify-center py-12">
          <div className="text-center">
            <AlertTriangle className="h-8 w-8 text-destructive mx-auto mb-4" />
            <p className="text-destructive mb-4">Failed to load water level data</p>
            <Button onClick={refetch} variant="outline" className="border-destructive/20 text-destructive hover:bg-destructive/10">
              Retry
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  }

  return (
    <Dialog open={isDialogOpen} onOpenChange={handleDialogOpenChange}>
      <Card className={`shadow hover:shadow-md border border-gray-300 bg-card backdrop-blur-sm 
        transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1
        ${isLow || isCritical ? 'ring-2 ring-destructive/50' : ''}
        rounded-2xl overflow-hidden relative group h-full flex flex-col`}>
        {/* Background overlay */}
        <div className="absolute inset-0 bg-muted/20"></div>
        
        <CardHeader className="pb-6 bg-muted/50 
          relative z-10">
          <div className="flex items-center justify-between">
            <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
              <DialogTrigger asChild>
                <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg cursor-pointer hover:bg-primary/20 transition-colors">
                  <Waves className="h-6 w-6 text-primary" />
                </div>
              </DialogTrigger>
              <span className="text-xl font-bold text-foreground tracking-tight">Water Level</span>
            </CardTitle>
          <Badge 
            variant={getStatusColor() === 'success' ? 'default' : getStatusColor() === 'warning' ? 'default' : 'destructive'}
            className={`
              ${getStatusColor() === 'success' ? 'bg-primary text-primary-foreground' : ''}
              ${getStatusColor() === 'warning' ? 'bg-warning text-foreground' : ''}
              ${getStatusColor() === 'destructive' ? 'bg-destructive text-destructive-foreground' : ''}
              font-semibold px-4 py-2 rounded-full text-sm border-0
            `}
          >
            {getStatusLabel()}
          </Badge>
        </div>
      </CardHeader>
      
      <CardContent className="space-y-6 relative z-10 flex-1">
        <div className="flex items-baseline gap-3 mt-4">
          <span className="text-3xl font-bold text-foreground">
            {waterLevelMm !== null ? level.toFixed(1) : '--'}%
          </span>
          <span className="text-lg font-medium text-muted-foreground">
            ({waterLevelMm !== null ? waterLevelMm.toFixed(0) : '--'}mm / {tankHeightMm}mm)
            </span>
        </div>
        
                {/* Simple Tank Visualization */}
            <div className="relative group/tank">
              <div className="w-full h-48 bg-muted rounded-lg border-2 border-border relative overflow-hidden">
                

                
                {/* Water fill */}
                <div 
                  className="absolute bottom-0 left-0 right-0 transition-all duration-1000 ease-out"
                  style={{ height: `${level}%`, backgroundColor: '#63C9E5' }}
                />
                
                {/* Level markers */}
                <div className="absolute inset-0 flex flex-col justify-between py-2">
                  {[100, 75, 50, 25, 0].map((mark) => (
                    <div key={mark} className="flex items-center justify-between px-2">
                      <div className="w-2 h-px bg-foreground/30" />
                      <span className="text-xs bg-transparent px-1 text-foreground">
                        {mark}%
                      </span>
                      <div className="w-2 h-px bg-foreground/30" />
                    </div>
                  ))}
                </div>
                
                {/* Current level indicator */}
                <div 
                  className="absolute left-0 right-0 h-px bg-destructive z-10"
                  style={{ bottom: `${level}%` }}
                >
                  <div className="absolute -right-1 w-2 h-2 bg-destructive rounded-full border border-background" />
                </div>
              </div>
            </div>
        
        <div className="text-sm text-muted-foreground font-medium border-t border-gray-300 pt-4">
          <div className="flex justify-between">
            <span>Low threshold: {lowThreshold}%</span>
            <span>Critical: 10%</span>
          </div>
        </div>
      </CardContent>

      {/* Professional Tank Configuration Dialog */}
      <DialogContent className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
            <DialogHeader className="pb-6">
              <DialogTitle className="flex flex-col text-xl font-bold text-foreground">
                <span className="text-lg font-semibold text-foreground">Tank Configuration</span>
                <span className="text-sm font-medium text-muted-foreground mt-0.5">Configure maximum tank height</span>
              </DialogTitle>
            </DialogHeader>
            
            <div className="space-y-6 py-4">
              <div className="space-y-3">
                <Label htmlFor="tank-height" className="text-base font-semibold text-foreground">
                  Maximum Tank Height (mm)
                </Label>
                <Input
                  id="tank-height"
                  type="number"
                  step="10"
                  min="100"
                  max="2000"
                  value={heightInput}
                  onChange={(e) => setHeightInput(e.target.value)}
                  placeholder="320"
                  className="text-lg py-3 border-border focus:border-primary focus:ring-primary/20"
                />
                <p className="text-sm text-muted-foreground font-medium">
                  Current: {tankHeightMm}mm • Valid range: 100-2000mm
                </p>
              </div>
              
              <div className="p-5 bg-muted rounded-xl border border-border">
                <h4 className="font-bold text-foreground mb-3 text-lg">Current Status</h4>
                <div className="grid grid-cols-1 gap-2 text-sm">
                  <div className="flex justify-between">
                    <span className="font-medium text-muted-foreground">Water Level:</span>
                    <span className="font-bold text-foreground">
                      {waterLevelMm !== null ? `${level.toFixed(1)}% (${waterLevelMm.toFixed(0)}mm)` : 'No data'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-medium text-muted-foreground">Tank Height:</span>
                    <span className="font-bold text-foreground">{tankHeightMm}mm</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-medium text-muted-foreground">Free Space:</span>
                    <span className="font-bold text-foreground">
                      {waterLevelMm !== null ? `${(tankHeightMm - waterLevelMm).toFixed(1)}mm` : 'No data'}
                    </span>
                  </div>
                </div>
              </div>
              
              <div className="flex gap-3">
                <Button 
                  variant="outline" 
                  onClick={() => setIsDialogOpen(false)} 
                  className="flex-1 py-3 border-border text-foreground hover:bg-muted"
                >
                  Cancel
                </Button>
                <Button 
                  onClick={handleSaveTankHeight} 
                  className="flex-1 py-3 bg-primary text-primary-foreground hover:opacity-90
                    shadow-lg hover:shadow-xl transition-all duration-200 border-0"
                >
                  Save Changes
                </Button>
              </div>
            </div>
          </DialogContent>
        </Card>
      </Dialog>
  );
};

export default WaterLevelCard;