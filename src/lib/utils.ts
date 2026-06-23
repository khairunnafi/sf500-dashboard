import { clsx, type ClassValue } from "clsx"
import { twMerge } from "tailwind-merge"
import { STORAGE_KEYS } from './storage-keys'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

/**
 * Clear all user-specific localStorage data to prevent data mixing between users
 * This should be called on logout and when a new user logs in
 */
export function clearUserLocalStorage() {
  const userSpecificKeys = [
    STORAGE_KEYS.SELECTED_DEVICE_MAC,
    STORAGE_KEYS.SELECTED_DEVICE_NAME,
    STORAGE_KEYS.ACTIVITY_LOGS,
    STORAGE_KEYS.ACTIVITY_SHOW_CONFIGURATION,
    STORAGE_KEYS.ACTIVITY_SHOW_RELAY,
    STORAGE_KEYS.DASHBOARD_LOCATION,
    STORAGE_KEYS.DASHBOARD_SITE_NAME,
    STORAGE_KEYS.RELAY_NAMES,
    STORAGE_KEYS.PWA_INSTALL_DISMISSED,
  ];

  userSpecificKeys.forEach(key => {
    localStorage.removeItem(key);
  });

  // Clear all timer states (pattern: timer_state_${deviceName})
  const timerStateKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(STORAGE_KEYS.TIMER_STATE_PREFIX)) {
      timerStateKeys.push(key);
    }
  }
  timerStateKeys.forEach(key => {
    localStorage.removeItem(key);
  });

  // Clear all MQTT sensor data cache (pattern: mqtt_sensor_data_${deviceName})
  const mqttCacheKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(STORAGE_KEYS.MQTT_SENSOR_DATA_PREFIX)) {
      mqttCacheKeys.push(key);
    }
  }
  mqttCacheKeys.forEach(key => {
    localStorage.removeItem(key);
  });

  // Clear per-device mixing pump preferences (keyed by device name, leaks across users)
  const mixingPumpKeys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key && key.startsWith(STORAGE_KEYS.MIXING_PUMP_PREF_PREFIX)) {
      mixingPumpKeys.push(key);
    }
  }
  mixingPumpKeys.forEach(key => {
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