import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Clock, Power, Target, Droplets, Sliders, Calendar, Play, ChevronLeft, ChevronRight, Settings } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { getConfigurationChanges } from '@/lib/supabase';

export interface ActivityLog {
  id: string;
  type: 'relay' | 'ec_target' | 'tank_max' | 'ec_range' | 'schedule_add' | 'schedule_run' | 'schedule_edit';
  message: string;
  timestamp: string;
  device?: string; // Device name/ID for filtering activities by device
  details?: Record<string, any>;
}

interface ActivityCardProps {
  onActivityLog?: (activity: ActivityLog) => void;
}

const ActivityCard: React.FC<ActivityCardProps> = ({ onActivityLog }) => {
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  
  // Activity category toggles - default both enabled
  const [showConfiguration, setShowConfiguration] = useState(() => {
    const saved = localStorage.getItem('activityShowConfiguration');
    return saved !== null ? saved === 'true' : true;
  });
  const [showRelay, setShowRelay] = useState(() => {
    const saved = localStorage.getItem('activityShowRelay');
    return saved !== null ? saved === 'true' : true;
  });
  
  const ITEMS_PER_PAGE = 6;
  const MAX_PAGES = 10;
  const MAX_ITEMS = ITEMS_PER_PAGE * MAX_PAGES; // 50 items total

  // Load activities from Supabase (relay_metrics) and localStorage on mount and when device changes
  useEffect(() => {
    const loadInitialActivities = async () => {
      const merged: ActivityLog[] = [];

      // 1) Load relay status history from Supabase (relay_metrics) for current device
      const selectedDeviceName = localStorage.getItem('selectedDeviceName');
      
      if (selectedDeviceName) {
        try {
          const { supabase } = await import('@/lib/supabase');
          const { data, error } = await supabase
            .from('relay_metrics')
            .select('*')
            .eq('device', selectedDeviceName)
            .order('updated_at', { ascending: false })
            .limit(MAX_ITEMS);

          if (error) {
            console.error('❌ Error fetching relay_metrics for activity list:', error);
          } else {
            if (data && data.length > 0) {
              const metricActivities: ActivityLog[] = data
                .map((row: any) => {
                  // Use updated_at (not created_at) as timestamp
                  const ts: string = row.updated_at || new Date().toISOString();

                  // Extract relay number from relay_id (e.g., "relay_01" -> "1", "relay_03" -> "3")
                  const relayId = row.relay_id || '';
                  const relayMatch = relayId.match(/(\d+)/);
                  if (!relayMatch) {
                    return null; // Skip if can't parse relay number
                  }

                  const relayNum = relayMatch[1].replace(/^0+/, '') || relayMatch[1]; // Remove leading zeros

                  // Only show relays 1 and 3 in activity list
                  if (relayNum !== '1' && relayNum !== '2') {
                    return null;
                  }

                  // Get relay name
                  const name = relayNum === '1' ? 'Dosing' : relayNum === '2' ? 'Mixing' : `Relay ${relayNum}`;
                  
                  // Get status (should be "ON" or "OFF")
                  const status = row.status || 'UNKNOWN';
                  const stateStr = status.toUpperCase() === 'ON' ? 'ON' : 'OFF';

                  const message = `${name} switched ${stateStr}`;

                  return {
                    id: `metric_${row.id ?? ts}`,
                    type: 'relay' as const,
                    message,
                    timestamp: ts,
                    details: row,
                  };
                })
                .filter((a) => a !== null) as ActivityLog[];

              merged.push(...metricActivities);
            }
          }
        } catch (err) {
          console.error('❌ Exception loading relay_metrics for activity list:', err);
        }
      }

      // 2) Load configuration changes from sensor_config table
      if (selectedDeviceName) {
        try {
          const configChanges = await getConfigurationChanges(selectedDeviceName, MAX_ITEMS);
          if (configChanges && configChanges.length > 0) {
            const configActivities: ActivityLog[] = configChanges.map((change) => ({
              id: `config_${change.type}_${change.device}_${change.timestamp}`,
              type: change.type,
              message: change.message,
              timestamp: change.timestamp,
              device: change.device,
              details: change.details,
            }));
            merged.push(...configActivities);
          }
        } catch (err) {
          console.error('❌ Exception loading configuration changes for activity list:', err);
        }
      }

      // 3) Load existing local activity logs (from logActivity calls) - filter by current device
      // Exclude configuration activities (ec_range, tank_max) since we fetch them from sensor_config
      // If no device is selected, don't load any activities from localStorage
      if (selectedDeviceName) {
        const saved = localStorage.getItem('activityLogs');
        if (saved) {
          try {
            const parsed = JSON.parse(saved) as ActivityLog[];
            // Filter activities by current device and exclude config activities
            const filtered = parsed.filter((activity) => {
              if (activity.device) {
                if (activity.device !== selectedDeviceName) return false;
              } else {
                // Exclude device-less activities when device is selected
                return false;
              }
              // Exclude config activities from localStorage (we get them from sensor_config)
              if (activity.type === 'ec_range' || activity.type === 'tank_max') {
                return false;
              }
              return true;
            });
            merged.push(...filtered);
          } catch {
            // Ignore parse errors
          }
        }
      }

      // 4) Deduplicate by id and message+timestamp, sort by timestamp desc and limit to MAX_ITEMS
      const seenIds = new Set<string>();
      const seenMessages = new Set<string>(); // Track by message + timestamp to catch duplicates with different IDs
      const deduplicated = merged.filter((a) => {
        if (!a || !a.timestamp || !a.id) return false;
        
        // First check by ID
        if (seenIds.has(a.id)) return false;
        seenIds.add(a.id);
        
        // Also check by message + timestamp (to catch duplicates from different sources)
        const messageKey = `${a.message}_${a.timestamp}`;
        if (seenMessages.has(messageKey)) return false;
        seenMessages.add(messageKey);
        
        return true;
      });

      const sorted = deduplicated
        .sort(
          (a, b) =>
            new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
        )
        .slice(0, MAX_ITEMS);

      // Ensure we never exceed MAX_ITEMS
      const finalActivities = sorted.slice(0, MAX_ITEMS);
      setActivities(finalActivities);
      // Only save to localStorage if device is selected (to avoid saving empty list when device is removed)
      if (selectedDeviceName) {
        localStorage.setItem('activityLogs', JSON.stringify(finalActivities));
      }
    };

    loadInitialActivities();
  }, []);

  // Reload activities when device changes
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'selectedDeviceName') {
        // Reload activities when device changes
        const loadInitialActivities = async () => {
          const merged: ActivityLog[] = [];
          const selectedDeviceName = localStorage.getItem('selectedDeviceName');
          
          if (selectedDeviceName) {
            try {
              const { supabase } = await import('@/lib/supabase');
              const { data, error } = await supabase
                .from('relay_metrics')
                .select('*')
                .eq('device', selectedDeviceName)
                .order('updated_at', { ascending: false })
                .limit(MAX_ITEMS);

              if (!error && data && data.length > 0) {
                const metricActivities: ActivityLog[] = data
                  .map((row: any) => {
                    const ts: string = row.updated_at || new Date().toISOString();

                    const relayId = row.relay_id || '';
                    const relayMatch = relayId.match(/(\d+)/);
                    if (!relayMatch) return null;

                    const relayNum = relayMatch[1].replace(/^0+/, '') || relayMatch[1];

                    if (relayNum !== '1' && relayNum !== '2') return null;

                    const name = relayNum === '1' ? 'Dosing' : relayNum === '2' ? 'Mixing' : `Relay ${relayNum}`;
                    const status = row.status || 'UNKNOWN';
                    const stateStr = status.toUpperCase() === 'ON' ? 'ON' : 'OFF';

                    return {
                      id: `metric_${row.id ?? ts}`,
                      type: 'relay' as const,
                      message: `${name} switched ${stateStr}`,
                      timestamp: ts,
                      device: selectedDeviceName,
                      details: row,
                    };
                  })
                  .filter((a) => a !== null) as ActivityLog[];

                merged.push(...metricActivities);
              }
            } catch (err) {
              console.error('❌ Error reloading relay_metrics:', err);
            }

            // Load configuration changes
            try {
              const { getConfigurationChanges } = await import('@/lib/supabase');
              const configChanges = await getConfigurationChanges(selectedDeviceName, MAX_ITEMS);
              if (configChanges && configChanges.length > 0) {
                const configActivities: ActivityLog[] = configChanges.map((change) => ({
                  id: `config_${change.type}_${change.device}_${change.timestamp}`,
                  type: change.type,
                  message: change.message,
                  timestamp: change.timestamp,
                  device: change.device,
                  details: change.details,
                }));
                merged.push(...configActivities);
              }
            } catch (err) {
              console.error('❌ Error reloading configuration changes:', err);
            }
          }

          // Load localStorage activities only if device is selected
          if (selectedDeviceName) {
            const saved = localStorage.getItem('activityLogs');
            if (saved) {
              try {
                const parsed = JSON.parse(saved) as ActivityLog[];
                // Filter activities by current device and exclude config activities
                const filtered = parsed.filter((activity) => {
                  if (activity.device) {
                    if (activity.device !== selectedDeviceName) return false;
                  } else {
                    // Exclude device-less activities when device is selected
                    return false;
                  }
                  // Exclude config activities from localStorage (we get them from sensor_config)
                  if (activity.type === 'ec_range' || activity.type === 'tank_max') {
                    return false;
                  }
                  return true;
                });
                merged.push(...filtered);
              } catch {}
            }
          }

          // Deduplicate by id and message+timestamp
          const seenIds = new Set<string>();
          const seenMessages = new Set<string>();
          const deduplicated = merged.filter((a) => {
            if (!a || !a.timestamp || !a.id) return false;
            
            // Check by ID
            if (seenIds.has(a.id)) return false;
            seenIds.add(a.id);
            
            // Also check by message + timestamp
            const messageKey = `${a.message}_${a.timestamp}`;
            if (seenMessages.has(messageKey)) return false;
            seenMessages.add(messageKey);
            
            return true;
          });

          const sorted = deduplicated
            .sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime())
            .slice(0, MAX_ITEMS);

          // Ensure we never exceed MAX_ITEMS
          const finalActivities = sorted.slice(0, MAX_ITEMS);
          setActivities(finalActivities);
          // Only save to localStorage if device is selected (to avoid saving empty list when device is removed)
          if (selectedDeviceName) {
            localStorage.setItem('activityLogs', JSON.stringify(finalActivities));
          }
        };

        loadInitialActivities();
      }
    };

    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  // Listen for new activities
  useEffect(() => {
    if (onActivityLog) {
      // This will be called from parent components
      const handleNewActivity = (activity: ActivityLog) => {
        const newActivities = [activity, ...activities].slice(0, MAX_ITEMS); // Keep last MAX_ITEMS
        setActivities(newActivities);
        localStorage.setItem('activityLogs', JSON.stringify(newActivities));
        // Reset to first page when new activity is added
        setCurrentPage(1);
      };
      
      // Store handler for parent to call
      (window as any).logActivity = handleNewActivity;
    }
    
    return () => {
      delete (window as any).logActivity;
    };
  }, [activities, onActivityLog]);

  // Also listen to localStorage changes (for cross-tab updates)
  useEffect(() => {
    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'activityLogs' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          // Limit to MAX_ITEMS (50)
          const limited = parsed.slice(0, MAX_ITEMS);
          setActivities(limited);
        } catch {
          // Ignore parse errors
        }
      }
    };
    
    window.addEventListener('storage', handleStorageChange);
    return () => window.removeEventListener('storage', handleStorageChange);
  }, []);

  const getActivityIcon = (type: ActivityLog['type']) => {
    switch (type) {
      case 'relay':
        return <Power className="h-4 w-4" />;
      case 'ec_target':
        return <Target className="h-4 w-4" />;
      case 'tank_max':
        return <Droplets className="h-4 w-4" />;
      case 'ec_range':
        return <Sliders className="h-4 w-4" />;
      case 'schedule_add':
        return <Calendar className="h-4 w-4" />;
      case 'schedule_run':
        return <Play className="h-4 w-4" />;
      case 'schedule_edit':
        return <Calendar className="h-4 w-4" />;
      default:
        return <Clock className="h-4 w-4" />;
    }
  };

  const getActivityColor = (type: ActivityLog['type']) => {
    switch (type) {
      case 'relay':
        return 'bg-blue-100 text-blue-700 border-blue-300';
      case 'ec_target':
        return 'bg-purple-100 text-purple-700 border-purple-300';
      case 'tank_max':
        return 'bg-cyan-100 text-cyan-700 border-cyan-300';
      case 'ec_range':
        return 'bg-orange-100 text-orange-700 border-orange-300';
      case 'schedule_add':
        return 'bg-green-100 text-green-700 border-green-300';
      case 'schedule_run':
        return 'bg-emerald-100 text-emerald-700 border-emerald-300';
      case 'schedule_edit':
        return 'bg-amber-100 text-amber-700 border-amber-300';
      default:
        return 'bg-slate-100 text-slate-700 border-slate-300';
    }
  };

  const formatTime = (timestamp: string) => {
    const date = new Date(timestamp);
    if (isNaN(date.getTime())) return '';

    const now = new Date();

    // Format time as 24-hour format e.g. "23:26:15" or "11:26:15"
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    const seconds = date.getSeconds().toString().padStart(2, '0');
    const timeString = `${hours}:${minutes}:${seconds}`;

    // Check if it's today
    const isSameDay =
      date.getFullYear() === now.getFullYear() &&
      date.getMonth() === now.getMonth() &&
      date.getDate() === now.getDate();

    if (isSameDay) {
      // Today: "23:26:15, Today"
      return `${timeString}, Today`;
    }

    // Calculate start of current week (Monday)
    const startOfWeek = new Date(now);
    const dayOfWeek = now.getDay();
    const diff = dayOfWeek === 0 ? 6 : dayOfWeek - 1; // Monday is 0
    startOfWeek.setDate(now.getDate() - diff);
    startOfWeek.setHours(0, 0, 0, 0);

    // Check if date is within current week
    if (date >= startOfWeek) {
      // This week: "23:26:15, Mon" or "23:26:15, Wed"
      const weekday = date.toLocaleDateString('en-US', { weekday: 'short' }); // e.g. "Mon", "Wed"
      return `${timeString}, ${weekday}`;
    }

    // Last week and earlier: "23:26:15, 10-12-25" (dd-mm-yy)
    const day = date.getDate().toString().padStart(2, '0');
    const month = (date.getMonth() + 1).toString().padStart(2, '0');
    const year = date.getFullYear().toString().slice(-2); // Last 2 digits of year
    return `${timeString}, ${day}-${month}-${year}`;
  };

  // Filter activities based on enabled categories
  const filteredActivities = activities.filter((activity) => {
    if (activity.type === 'relay' && !showRelay) return false;
    if ((activity.type === 'ec_range' || activity.type === 'tank_max') && !showConfiguration) return false;
    // Show other types (schedule_add, schedule_run, schedule_edit) if either category is enabled
    if (activity.type !== 'relay' && activity.type !== 'ec_range' && activity.type !== 'tank_max') {
      return showConfiguration || showRelay;
    }
    return true;
  });

  // Calculate pagination
  const totalPages = Math.min(Math.ceil(filteredActivities.length / ITEMS_PER_PAGE), MAX_PAGES);
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = startIndex + ITEMS_PER_PAGE;
  const currentActivities = filteredActivities.slice(startIndex, endIndex);

  const handlePreviousPage = () => {
    if (currentPage > 1) {
      setCurrentPage(currentPage - 1);
    }
  };

  const handleNextPage = () => {
    if (currentPage < totalPages) {
      setCurrentPage(currentPage + 1);
    }
  };

  // Update current page if it exceeds total pages
  // Also ensure activities never exceed MAX_ITEMS
  useEffect(() => {
    // Ensure activities array never exceeds MAX_ITEMS
    if (activities.length > MAX_ITEMS) {
      const limited = activities.slice(0, MAX_ITEMS);
      setActivities(limited);
      localStorage.setItem('activityLogs', JSON.stringify(limited));
      return;
    }

    // Recalculate filtered activities for pagination
    const filtered = activities.filter((activity) => {
      if (activity.type === 'relay' && !showRelay) return false;
      if ((activity.type === 'ec_range' || activity.type === 'tank_max') && !showConfiguration) return false;
      if (activity.type !== 'relay' && activity.type !== 'ec_range' && activity.type !== 'tank_max') {
        return showConfiguration || showRelay;
      }
      return true;
    });
    
    const calculatedTotalPages = Math.min(Math.ceil(filtered.length / ITEMS_PER_PAGE), MAX_PAGES);
    if (currentPage > calculatedTotalPages && calculatedTotalPages > 0) {
      setCurrentPage(calculatedTotalPages);
    }
  }, [activities.length, currentPage, showConfiguration, showRelay]);

  return (
    <Card className="h-full flex flex-col border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group shadow hover:shadow-md" style={{ maxHeight: '100%' }}>
      <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <Dialog open={isSettingsOpen} onOpenChange={setIsSettingsOpen}>
              <DialogTrigger asChild>
                <button className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg hover:bg-primary/20 transition-colors cursor-pointer">
                  <Clock className="h-6 w-6 text-primary" />
                </button>
              </DialogTrigger>
              <DialogContent className="sm:max-w-lg shadow-2xl border-border bg-card rounded-2xl">
                <DialogHeader>
                  <DialogTitle>Activity Settings</DialogTitle>
                </DialogHeader>
                <div className="space-y-4 py-4">
                  <div className="flex items-center justify-between gap-4">
                    <Label htmlFor="show-configuration" className="text-base font-semibold text-foreground">
                      Configuration
                    </Label>
                    <button
                      type="button"
                      onClick={() => {
                        const newValue = !showConfiguration;
                        setShowConfiguration(newValue);
                        localStorage.setItem('activityShowConfiguration', String(newValue));
                      }}
                      className={`relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                        showConfiguration
                          ? 'bg-primary focus-visible:ring-primary/50'
                          : 'bg-slate-300 focus-visible:ring-slate-400'
                      }`}
                      aria-pressed={showConfiguration}
                      aria-label="Toggle configuration"
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-300 ${
                          showConfiguration ? 'translate-x-7' : 'translate-x-2'
                        }`}
                      />
                    </button>
                  </div>
                  
                  <div className="flex items-center justify-between gap-4">
                    <Label htmlFor="show-relay" className="text-base font-semibold text-foreground">
                      Relay
                    </Label>
                    <button
                      type="button"
                      onClick={() => {
                        const newValue = !showRelay;
                        setShowRelay(newValue);
                        localStorage.setItem('activityShowRelay', String(newValue));
                      }}
                      className={`relative inline-flex h-7 w-14 items-center rounded-full transition-colors duration-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 ${
                        showRelay
                          ? 'bg-primary focus-visible:ring-primary/50'
                          : 'bg-slate-300 focus-visible:ring-slate-400'
                      }`}
                      aria-pressed={showRelay}
                      aria-label="Toggle relay"
                    >
                      <span
                        className={`inline-block h-5 w-5 transform rounded-full bg-white shadow transition duration-300 ${
                          showRelay ? 'translate-x-7' : 'translate-x-2'
                        }`}
                      />
                    </button>
                  </div>
                </div>
              </DialogContent>
            </Dialog>
            Activity
          </CardTitle>
        </div>
      </CardHeader>
      
      <CardContent className="flex-1 overflow-hidden flex flex-col min-h-0">
        {filteredActivities.length === 0 ? (
          <div className="flex-1 flex items-center justify-center text-center py-8 min-h-0">
            <div>
              <Clock className="h-12 w-12 mx-auto mb-3 text-slate-300" />
              <p className="text-sm text-slate-500">No activities recorded yet</p>
            </div>
          </div>
        ) : (
          <>
            <div className="flex-1 space-y-2 min-h-0">
              {currentActivities.map((activity) => (
                <div
                  key={activity.id}
                  className="flex items-center justify-between gap-3 p-3 rounded-lg bg-slate-50 hover:bg-slate-100 transition-colors border border-slate-200"
                >
                  <p className="text-sm font-medium text-slate-800 leading-tight flex-1">
                    {activity.message}
                  </p>
                  <p className="text-xs text-slate-500 whitespace-nowrap italic">
                    {formatTime(activity.timestamp)}
                  </p>
                </div>
              ))}
            </div>
            
            {/* Pagination Controls */}
            {totalPages > 1 && (
              <div className="flex items-center justify-between pt-4 mt-4 border-t border-slate-200">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handlePreviousPage}
                  disabled={currentPage === 1}
                  className="h-8 px-3"
                >
                  <ChevronLeft className="h-4 w-4 mr-1" />
                  Previous
                </Button>
                <span className="text-sm text-slate-600">
                  Page {currentPage} of {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={handleNextPage}
                  disabled={currentPage === totalPages}
                  className="h-8 px-3"
                >
                  Next
                  <ChevronRight className="h-4 w-4 ml-1" />
                </Button>
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
};

// Helper function to log activities (can be called from anywhere)
export const logActivity = (type: ActivityLog['type'], message: string, details?: Record<string, any>) => {
  // Get current device name from localStorage
  const selectedDeviceName = localStorage.getItem('selectedDeviceName');
  
  const activity: ActivityLog = {
    id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    type,
    message,
    timestamp: new Date().toISOString(),
    device: selectedDeviceName || undefined, // Include device name for filtering
    details
  };

  const saved = localStorage.getItem('activityLogs');
  let activities: ActivityLog[] = [];
  
  if (saved) {
    try {
      activities = JSON.parse(saved);
    } catch {
      activities = [];
    }
  }

  // Use the same MAX_ITEMS constant as the component (60 items = 6 per page * 10 pages)
  const MAX_ITEMS = 6 * 10; // 6 items per page * 10 pages = 60 items (matches component constants)
  const newActivities = [activity, ...activities].slice(0, MAX_ITEMS); // Keep last 60
  localStorage.setItem('activityLogs', JSON.stringify(newActivities));

  // Trigger storage event for cross-tab updates
  window.dispatchEvent(new StorageEvent('storage', {
    key: 'activityLogs',
    newValue: JSON.stringify(newActivities)
  }));

  // Call global handler if available
  if ((window as any).logActivity) {
    (window as any).logActivity(activity);
  }
};

export default ActivityCard;

