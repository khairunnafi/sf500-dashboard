import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Clear all user-specific localStorage data to prevent data mixing between users
 * This should be called on logout and when a new user logs in
 */
export function clearUserLocalStorage() {
  // List of all user-specific localStorage keys that should be cleared
  const userSpecificKeys = [
    'selectedDeviceMAC',
    'selectedDeviceName',
    'activityLogs',
    'activityShowConfiguration',
    'activityShowRelay',
    'dashboard_location',
    'dashboard_siteName',
    'relayNames',
    'pwa-install-dismissed', // Optional: keep this if you want PWA prompt to show again
  ];

  // Clear all user-specific keys
  userSpecificKeys.forEach(key => {
    localStorage.removeItem(key);
  });

  // Clear all timer states (they follow the pattern: timer_state_${deviceName})
  const timerStateKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith('timer_state_')) {
      timerStateKeys.push(key);
    }
  }
  timerStateKeys.forEach(key => {
    localStorage.removeItem(key);
  });

  // Clear all MQTT sensor data cache (they follow the pattern: mqtt_sensor_data_${deviceName})
  const mqttCacheKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && (key.startsWith('mqtt_sensor_data_') || key.startsWith('mqtt_lastValues_'))) {
      mqttCacheKeys.push(key);
    }
  }
  mqttCacheKeys.forEach(key => {
    localStorage.removeItem(key);
  });
}

/**
 * Clear React Query cache - call this when user changes or logs out
 * This prevents cached user data from showing for the next user
 * @param queryClient - The React Query client instance (optional, will import if not provided)
 */
export async function clearReactQueryCache(queryClient?: any) {
  let client = queryClient;
  
  // If no client provided, try to import it
  if (!client) {
    try {
      const appModule = await import('../App');
      client = appModule.queryClient;
    } catch (error) {
      console.warn('⚠️ Could not import queryClient, cache may not be cleared');
      return;
    }
  }
  
  if (client) {
    // Clear all queries to prevent data mixing
    client.clear();
    console.log('✅ React Query cache cleared');
  }
}