import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Clock, Power, Target, Droplets, Sliders, Calendar, Play, Trash2, ChevronLeft, ChevronRight } from 'lucide-react';
import { Button } from '@/components/ui/button';

export interface ActivityLog {
  id: string;
  type: 'relay' | 'ec_target' | 'tank_max' | 'ec_range' | 'schedule_add' | 'schedule_run' | 'schedule_edit';
  message: string;
  timestamp: string;
  details?: Record<string, any>;
}

interface ActivityCardProps {
  onActivityLog?: (activity: ActivityLog) => void;
}

const ActivityCard: React.FC<ActivityCardProps> = ({ onActivityLog }) => {
  const [activities, setActivities] = useState<ActivityLog[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  
  const ITEMS_PER_PAGE = 5;
  const MAX_PAGES = 10;
  const MAX_ITEMS = ITEMS_PER_PAGE * MAX_PAGES; // 50 items total

  // Load activities from localStorage on mount
  useEffect(() => {
    const saved = localStorage.getItem('activityLogs');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        // Limit to MAX_ITEMS (50)
        const limited = parsed.slice(0, MAX_ITEMS);
        setActivities(limited);
        if (parsed.length !== limited.length) {
          localStorage.setItem('activityLogs', JSON.stringify(limited));
        }
      } catch {
        setActivities([]);
      }
    }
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
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    const diffHours = Math.floor(diffMs / 3600000);
    const diffDays = Math.floor(diffMs / 86400000);

    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins}m ago`;
    if (diffHours < 24) return `${diffHours}h ago`;
    if (diffDays < 7) return `${diffDays}d ago`;
    
    return date.toLocaleDateString('en-US', { 
      month: 'short', 
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  };

  const handleClearActivities = () => {
    setActivities([]);
    setCurrentPage(1);
    localStorage.removeItem('activityLogs');
    
    // Trigger storage event for cross-tab updates
    window.dispatchEvent(new StorageEvent('storage', {
      key: 'activityLogs',
      newValue: null
    }));
  };

  // Calculate pagination
  const totalPages = Math.min(Math.ceil(activities.length / ITEMS_PER_PAGE), MAX_PAGES);
  const startIndex = (currentPage - 1) * ITEMS_PER_PAGE;
  const endIndex = startIndex + ITEMS_PER_PAGE;
  const currentActivities = activities.slice(startIndex, endIndex);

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
  useEffect(() => {
    const calculatedTotalPages = Math.min(Math.ceil(activities.length / ITEMS_PER_PAGE), MAX_PAGES);
    if (currentPage > calculatedTotalPages && calculatedTotalPages > 0) {
      setCurrentPage(calculatedTotalPages);
    }
  }, [activities.length, currentPage]);

  return (
    <Card className="h-full flex flex-col border border-gray-300 bg-card backdrop-blur-sm transition-all duration-300 ease-in-out transform hover:scale-[1.02] hover:-translate-y-1 rounded-2xl overflow-hidden relative group shadow hover:shadow-md" style={{ maxHeight: '100%' }}>
      <CardHeader className="pb-6 bg-muted/50 relative z-10">
        <div className="flex items-center justify-between">
          <CardTitle className="text-xl font-bold text-foreground flex items-center gap-3 tracking-tight">
            <div className="p-3 bg-primary/10 rounded-xl border border-primary/20 shadow-lg">
              <Clock className="h-6 w-6 text-primary" />
            </div>
            Activity
          </CardTitle>
          {activities.length > 0 && (
            <Button
              variant="ghost"
              size="sm"
              onClick={handleClearActivities}
              className="h-8 w-8 p-0 text-muted-foreground hover:text-destructive"
              title="Clear all activities"
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </CardHeader>
      
      <CardContent className="flex-1 overflow-hidden flex flex-col min-h-0">
        {activities.length === 0 ? (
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
                  <p className="text-xs text-slate-500 whitespace-nowrap">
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
  const activity: ActivityLog = {
    id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
    type,
    message,
    timestamp: new Date().toISOString(),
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

  const MAX_ITEMS = 5 * 10; // 5 items per page * 10 pages = 50 items
  const newActivities = [activity, ...activities].slice(0, MAX_ITEMS); // Keep last 50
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

