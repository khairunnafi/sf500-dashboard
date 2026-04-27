import { useState, useEffect } from 'react';
import { STORAGE_KEYS } from '@/lib/storage-keys';

/**
 * Returns the currently selected device name from localStorage,
 * kept in sync with both same-tab and cross-tab changes.
 *
 * Same-tab changes are signalled via a 'device-selected' CustomEvent
 * dispatched by handleDeviceSelect in Dashboard.tsx — no polling needed.
 */
export function useSelectedDevice(): string | null {
  const [deviceName, setDeviceName] = useState<string | null>(() =>
    localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME)
  );

  useEffect(() => {
    // Cross-tab: standard storage event
    const handleStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEYS.SELECTED_DEVICE_NAME) {
        setDeviceName(e.newValue);
      }
    };

    // Same-tab: custom event dispatched from handleDeviceSelect
    const handleDeviceSelected = () => {
      setDeviceName(localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME));
    };

    window.addEventListener('storage', handleStorage);
    window.addEventListener('device-selected', handleDeviceSelected);

    return () => {
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener('device-selected', handleDeviceSelected);
    };
  }, []);

  return deviceName;
}
