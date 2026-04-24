import { useState, useEffect } from 'react';
import { STORAGE_KEYS } from '@/lib/storage-keys';

/**
 * Returns the currently selected device name from localStorage,
 * kept in sync with both same-tab and cross-tab changes.
 */
export function useSelectedDevice(): string | null {
  const [deviceName, setDeviceName] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME)
  );

  useEffect(() => {
    // Cross-tab changes
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.SELECTED_DEVICE_NAME) {
        setDeviceName(e.newValue);
      }
    };
    window.addEventListener('storage', handleStorage);

    // Same-tab polling (storage events don't fire within the same tab)
    const interval = setInterval(() => {
      setDeviceName(prev => {
        const current = localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME);
        return current !== prev ? current : prev;
      });
    }, 500);

    return () => {
      window.removeEventListener('storage', handleStorage);
      clearInterval(interval);
    };
  }, []);

  return deviceName;
}
