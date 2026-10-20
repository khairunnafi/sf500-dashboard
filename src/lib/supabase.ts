import { createClient, SupabaseClient } from '@supabase/supabase-js'
import { STORAGE_KEYS } from './storage-keys'
import { throttleMs } from './throttle'
import { isWarrantyExpired, todayDateStr } from './maintenance-utils'
import type { FarmLogCategory, FarmLogEntry, FarmLogUnit } from './farm-log'

const supabaseUrl = 'https://qkqeysggrqhxizkdmbhx.supabase.co'
const supabaseAnonKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InFrcWV5c2dncnFoeGl6a2RtYmh4Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NjM2OTI1MjgsImV4cCI6MjA3OTI2ODUyOH0.86jmhXmxIcohMizA2y5kbv_3x5a_BCq2ZTWZCGZnsSY'

// Create singleton client with explicit storage key to prevent multiple instances warning
let supabaseInstance: SupabaseClient | null = null

export const supabase: SupabaseClient = (() => {
  if (!supabaseInstance) {
    supabaseInstance = createClient(supabaseUrl, supabaseAnonKey, {
      auth: {
        storageKey: 'sf500-auth',
        autoRefreshToken: true,
        persistSession: true,
        detectSessionInUrl: true
      }
    })
  }
  return supabaseInstance
})()


// Database types
export interface History24hData {
  device: string
  sensor_id: string
  value: number
  linechart: any
  local_ts: string
}

// Parsed sensor information from device_management.sensor column
export interface ParsedSensorInfo {
  type: string
  id: string | number
  sensor_id: string  // Formatted as: <type_prefix>_<2_digit_id> (e.g., "ec_03", "wl_13", "relay_01")
}

/**
 * Extracts the trailing numeric Modbus ID from a sensor_id like 'amb_20' or
 * 'met_35' -> '20' / '35'. Used to build sensor_metrics-prefix IDs (at_/ah_/al_)
 * generically regardless of which physical sensor a presence entry came from.
 */
export function sensorNumericId(sensorId: string): string {
  const parts = sensorId.split('_')
  return parts[parts.length - 1] ?? ''
}

/**
 * Map sensor type to prefix for sensor_id formatting
 */
function getSensorTypePrefix(sensorType: string): string {
  const normalized = sensorType.toLowerCase().trim()
  
  // EC Sensor variations
  if (normalized.includes('ec') || normalized.includes('electrical conductivity')) {
    return 'ec'
  }
  
  // Water Level variations
  if (normalized.includes('water level') || normalized.includes('waterlevel') || normalized === 'wl') {
    return 'wl'
  }
  
  // Relay variations
  if (normalized.includes('relay')) {
    return 'relay'
  }
  
  // pH Sensor
  if (normalized.includes('ph') || normalized.includes('ph sensor')) {
    return 'ph'
  }
  
  // Temperature
  if (normalized.includes('temp') || normalized.includes('temperature')) {
    return 'temp'
  }
  
  // DO Sensor (Dissolved Oxygen)
  if (normalized.includes('do') || normalized.includes('dissolved oxygen')) {
    return 'do'
  }
  
  // ORP Sensor
  if (normalized.includes('orp')) {
    return 'orp'
  }
  
  // Default: use first 3-4 characters of the type, lowercase
  return normalized.replace(/[^a-z0-9]/g, '').slice(0, 4) || 'sensor'
}

/**
 * Format sensor ID as 2-digit zero-padded string
 */
function formatSensorId(id: string | number): string {
  const numId = typeof id === 'string' ? parseInt(id, 10) : id
  if (isNaN(numId)) {
    return '00'
  }
  return numId.toString().padStart(2, '0')
}

// NOTE: Old single-row sensor_config functions removed - replaced by device-specific configs
// (getECConfig, getWaterLevelConfig, saveECConfig, saveWaterLevelConfig)

/**
 * Fetch sensor information from device_management table for a specific device
 * Returns parsed sensor types and IDs from the sensor column
 * NOTE: This is different from getSensorsByDevice() which gets from sensor_management table
 */
export async function getDeviceSensorInfo(deviceName: string): Promise<ParsedSensorInfo[] | null> {
  try {
    const { data, error } = await supabase
      .from('device_management')
      .select('sensor')
      .eq('device', deviceName)
      .maybeSingle()

    if (error) {
      console.error('❌ getDeviceSensors error:', error)
      return null
    }

    if (!data || !data.sensor) {
      console.warn(`⚠️ No sensor data found for device: ${deviceName}`)
      return null
    }

    // Parse sensor data (could be JSON, JSONB, or string format)
    let sensors: ParsedSensorInfo[] = []
    
    try {
      // Helper to create sensor info with formatted sensor_id
      const createSensorInfo = (type: string, id: string | number): ParsedSensorInfo => {
        const prefix = getSensorTypePrefix(type)
        const formattedId = formatSensorId(id)
        const sensor_id = `${prefix}_${formattedId}`
        return {
          type,
          id,
          sensor_id
        }
      }
      
      // Helper to extract sensor type and ID from various formats
      const extractSensorInfo = (s: any): { type: string; id: string | number } => {
        // Check if the object itself has ID and type properties directly (e.g., {ID: '3', type: 'EC', status: 'online'})
        if (s.ID !== undefined && s.type) {
          const sensorType = s.type // 'sensor1', 'sensor2', 'sensor3', or 'EC', 'WL', 'RELAY'
          const sensorId = s.ID // '1', '3', '13'
          
          // Map sensor type codes to full names
          let fullType = sensorType
          if (sensorType === 'EC' || sensorType === 'sensor2') fullType = 'EC Sensor'
          else if (sensorType === 'WL' || sensorType === 'sensor3') fullType = 'Water Level'
          else if (sensorType === 'RELAY' || sensorType === 'sensor1') fullType = 'Relay'
          // If it's sensor1/sensor2/sensor3, we need to infer from ID or use a mapping
          else if (sensorType.startsWith('sensor')) {
            // Try to infer from ID: 3 is typically EC, 13 is Water Level, 1 is Relay
            if (sensorId === '3' || sensorId === 3) fullType = 'EC Sensor'
            else if (sensorId === '13' || sensorId === 13) fullType = 'Water Level'
            else if (sensorId === '1' || sensorId === 1) fullType = 'Relay'
          }
          
          return { type: fullType, id: sensorId }
        }
        
        // Check if id is an object with ID and type properties (e.g., {id: {ID: '3', type: 'EC', status: 'online'}})
        if (s.id && typeof s.id === 'object' && s.id.ID !== undefined && s.id.type) {
          const sensorType = s.id.type
          const sensorId = s.id.ID
          
          let fullType = sensorType
          if (sensorType === 'EC') fullType = 'EC Sensor'
          else if (sensorType === 'WL') fullType = 'Water Level'
          else if (sensorType === 'RELAY') fullType = 'Relay'
          
          return { type: fullType, id: sensorId }
        }
        
        // Fallback to original logic
        const type = s.type || s.sensor_type || (s.id?.type) || String(s)
        const id = s.ID || s.id?.ID || s.id || s.sensor_id || s
        return { type, id }
      }
      
      // If it's already an array/object, use it directly
      if (Array.isArray(data.sensor)) {
        sensors = data.sensor.map((s: any) => {
          const { type, id } = extractSensorInfo(s)
          return createSensorInfo(type, id)
        })
      } 
      // If it's a JSON string, parse it
      else if (typeof data.sensor === 'string') {
        const parsed = JSON.parse(data.sensor)
        if (Array.isArray(parsed)) {
          sensors = parsed.map((s: any) => {
            const { type, id } = extractSensorInfo(s)
            return createSensorInfo(type, id)
          })
        } else if (typeof parsed === 'object') {
          // If it's an object, convert to array
          // Use the type from the value object, not the key
          sensors = Object.entries(parsed).map(([key, value]: [string, any]) => {
            const { type, id } = extractSensorInfo(value)
            return createSensorInfo(type, id)
          })
        }
      }
      // If it's an object, convert to array
      else if (typeof data.sensor === 'object') {
        // Use the type from the value object, not the key
        sensors = Object.entries(data.sensor).map(([key, value]: [string, any]) => {
          const { type, id } = extractSensorInfo(value)
          return createSensorInfo(type, id)
        })
      }

      return sensors
    } catch (parseError) {
      console.error('❌ Error parsing sensor data:', parseError)
      console.error('Raw sensor data:', data.sensor)
      return null
    }
  } catch (err) {
    console.error('❌ getDeviceSensors exception:', err)
    return null
  }
}

// New sensor_config table structure (device-based, per-sensor configs)
export interface DeviceSensorConfig {
  id?: number
  device: string
  sensor_id: string
  min_thres: number | null
  max_thres: number | null
  updated_at?: string
}

// Shared helper: check-then-upsert a row in sensor_config
async function upsertSensorConfig(
  deviceName: string,
  sensorId: string,
  payload: Record<string, unknown>,
  context: string
): Promise<{ success: boolean; error?: string }> {
  const { data: existing, error: checkError } = await supabase
    .from('sensor_config')
    .select('id')
    .eq('device', deviceName)
    .eq('sensor_id', sensorId)
    .maybeSingle()

  if (checkError) {
    console.error('❌ Error checking existing config:', checkError)
    return { success: false, error: `Check failed: ${checkError.message}` }
  }

  const configData = { device: deviceName, sensor_id: sensorId, ...payload, updated_at: new Date().toISOString() }

  const { error } = existing
    ? await supabase.from('sensor_config').update(configData).eq('device', deviceName).eq('sensor_id', sensorId)
    : await supabase.from('sensor_config').insert(configData)

  if (error) {
    const errorMsg = `Database error: ${error.message || JSON.stringify(error)}`
    console.error(`❌ ${context} error:`, error)
    return { success: false, error: errorMsg }
  }

  return { success: true }
}

/**
 * Save EC sensor configuration to sensor_config table
 */
export async function saveECConfig(deviceName: string, min: number, max: number): Promise<{ success: boolean; error?: string }> {
  try {
    const sensors = await getDeviceSensorInfo(deviceName)
    if (!sensors || sensors.length === 0) {
      const errorMsg = `No sensors found for device: ${deviceName}`
      console.error('❌', errorMsg)
      return { success: false, error: errorMsg }
    }
    const ecSensor = sensors.find(s => s.sensor_id.startsWith('ec_'))
    if (!ecSensor) {
      const errorMsg = `EC sensor not found for device: ${deviceName}. Available sensors: ${sensors.map(s => s.sensor_id).join(', ')}`
      console.error('❌', errorMsg)
      return { success: false, error: errorMsg }
    }
    return upsertSensorConfig(deviceName, ecSensor.sensor_id, { min_thres: min, max_thres: max }, 'saveECConfig')
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error('❌ saveECConfig exception:', err)
    return { success: false, error: errorMsg }
  }
}

/**
 * Fetch configuration changes from sensor_config table for activity list
 * Returns EC range and tank max height changes with timestamps
 */
export async function getConfigurationChanges(deviceName: string, limit: number = 50): Promise<Array<{ type: 'ec_range' | 'tank_max'; message: string; timestamp: string; device: string; details: any }>> {
  try {
    const changes: Array<{ type: 'ec_range' | 'tank_max'; message: string; timestamp: string; device: string; details: any }> = [];

    // Get device sensors to find EC and Water Level sensor_ids
    const sensors = await getDeviceSensorInfo(deviceName);
    
    if (!sensors || sensors.length === 0) {
      return changes;
    }

    const ecSensor = sensors.find(s => s.sensor_id.startsWith('ec_'));
    const wlSensor = sensors.find(s => s.sensor_id.startsWith('wl_'));

    // Fetch EC config changes
    if (ecSensor) {
      const { data: ecConfigs, error: ecError } = await supabase
        .from('sensor_config')
        .select('min_thres, max_thres, updated_at')
        .eq('device', deviceName)
        .eq('sensor_id', ecSensor.sensor_id)
        .not('updated_at', 'is', null)
        .order('updated_at', { ascending: false })
        .limit(limit);

      if (!ecError && ecConfigs && ecConfigs.length > 0) {
        ecConfigs.forEach((config) => {
          if (config.updated_at) {
            const min = config.min_thres ?? 0;
            const max = config.max_thres ?? 0;
            changes.push({
              type: 'ec_range',
              message: `EC range updated to ${min.toFixed(1)}-${max.toFixed(1)} mS/cm`,
              timestamp: config.updated_at,
              device: deviceName,
              details: { min_thres: min, max_thres: max }
            });
          }
        });
      }
    }

    // Fetch Water Level config changes
    if (wlSensor) {
      const { data: wlConfigs, error: wlError } = await supabase
        .from('sensor_config')
        .select('max_thres, updated_at')
        .eq('device', deviceName)
        .eq('sensor_id', wlSensor.sensor_id)
        .not('updated_at', 'is', null)
        .order('updated_at', { ascending: false })
        .limit(limit);

      if (!wlError && wlConfigs && wlConfigs.length > 0) {
        wlConfigs.forEach((config) => {
          if (config.updated_at) {
            changes.push({
              type: 'tank_max',
              message: `Tank max height updated to ${config.max_thres ?? 0}mm`,
              timestamp: config.updated_at,
              device: deviceName,
              details: { max_thres: config.max_thres }
            });
          }
        });
      }
    }

    return changes;
  } catch (err: any) {
    console.error('❌ getConfigurationChanges exception:', err);
    return [];
  }
}

/**
 * Fetch EC sensor configuration from sensor_config table
 */
export async function getECConfig(deviceName: string): Promise<{ success: boolean; min?: number; max?: number; error?: string }> {
  try {
    // Get device sensors to find EC sensor_id
    const sensors = await getDeviceSensorInfo(deviceName)
    
    if (!sensors || sensors.length === 0) {
      return { success: false, error: `No sensors found for device: ${deviceName}` }
    }

    // Find EC sensor
    const ecSensor = sensors.find(s => s.sensor_id.startsWith('ec_'))
    if (!ecSensor) {
      return { success: false, error: `EC sensor not found for device: ${deviceName}` }
    }

    // Fetch config
    const { data, error } = await supabase
      .from('sensor_config')
      .select('min_thres, max_thres')
      .eq('device', deviceName)
      .eq('sensor_id', ecSensor.sensor_id)
      .maybeSingle()

    if (error) {
      console.error('❌ Error fetching EC config:', error)
      return { success: false, error: error.message }
    }

    if (data) {
      return { 
        success: true, 
        min: data.min_thres ?? undefined, 
        max: data.max_thres ?? undefined 
      }
    }

    return { success: true } // No config found, use defaults
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error('❌ getECConfig exception:', err)
    return { success: false, error: errorMsg }
  }
}

/**
 * Save Water Level sensor configuration (tank max) to sensor_config table
 */
export async function saveWaterLevelConfig(deviceName: string, tankMax: number): Promise<{ success: boolean; error?: string }> {
  try {
    const sensors = await getDeviceSensorInfo(deviceName)
    if (!sensors || sensors.length === 0) {
      const errorMsg = `No sensors found for device: ${deviceName}`
      console.error('❌', errorMsg)
      return { success: false, error: errorMsg }
    }
    const wlSensor = sensors.find(s => s.sensor_id.startsWith('wl_'))
    if (!wlSensor) {
      const errorMsg = `Water Level sensor not found for device: ${deviceName}. Available sensors: ${sensors.map(s => s.sensor_id).join(', ')}`
      console.error('❌', errorMsg)
      return { success: false, error: errorMsg }
    }
    return upsertSensorConfig(deviceName, wlSensor.sensor_id, { max_thres: tankMax }, 'saveWaterLevelConfig')
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error('❌ saveWaterLevelConfig exception:', err)
    return { success: false, error: errorMsg }
  }
}

export async function saveWaterCapacity(deviceName: string, maxCapacityLitres: number): Promise<{ success: boolean; error?: string }> {
  try {
    const sensors = await getDeviceSensorInfo(deviceName)
    if (!sensors || sensors.length === 0) return { success: false, error: `No sensors found for device: ${deviceName}` }
    const wlSensor = sensors.find(s => s.sensor_id.startsWith('wl_'))
    if (!wlSensor) return { success: false, error: `Water Level sensor not found for device: ${deviceName}` }
    return upsertSensorConfig(deviceName, wlSensor.sensor_id, { min_thres: maxCapacityLitres }, 'saveWaterCapacity')
  } catch (err: any) {
    console.error('❌ saveWaterCapacity exception:', err)
    return { success: false, error: `Exception: ${err?.message || String(err)}` }
  }
}

/**
 * Save both tank height (max_thres) and capacity (min_thres) in a single write.
 * Replaces calling saveWaterLevelConfig + saveWaterCapacity separately, which
 * caused a race condition that inserted duplicate sensor_config rows.
 */
export async function saveTankConfig(
  deviceName: string,
  tankHeightMm: number,
  maxCapacityLitres: number,
  sensorId?: string,
): Promise<{ success: boolean; error?: string }> {
  try {
    const sensors = await getDeviceSensorInfo(deviceName)
    if (!sensors || sensors.length === 0) return { success: false, error: `No sensors found for device: ${deviceName}` }
    const wlSensor = sensorId
      ? sensors.find(s => s.sensor_id === sensorId)
      : sensors.find(s => s.sensor_id.startsWith('wl_'))
    if (!wlSensor) return { success: false, error: `Water Level sensor not found for device: ${deviceName}` }
    return upsertSensorConfig(deviceName, wlSensor.sensor_id, { max_thres: tankHeightMm, min_thres: maxCapacityLitres }, 'saveTankConfig')
  } catch (err: any) {
    console.error('❌ saveTankConfig exception:', err)
    return { success: false, error: `Exception: ${err?.message || String(err)}` }
  }
}

/**
 * Get user's location (city/state) from device_management table
 * Gets location from the specified device, or the first device if not specified
 * @param deviceName - Optional device name to get location from. If not provided, uses selectedDeviceName from localStorage or first device
 */
export async function getUserLocation(deviceName?: string): Promise<{ success: boolean; city?: string; state?: string; country?: string; error?: string }> {
  try {
    // Get current user
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, error: 'User not authenticated' };
    }

    // Get user profile to find their devices
    const profile = await getCurrentUserProfile();
    const allowedDevices: string[] = profile?.device ?? [];

    if (!allowedDevices || allowedDevices.length === 0) {
      return { success: true }; // No devices, no location
    }

    // Determine which device to use: provided deviceName, selectedDeviceName from localStorage, or first device
    let targetDevice = deviceName;
    if (!targetDevice) {
      // Try to get from localStorage (currently selected device)
      const selectedDeviceName = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME) : null;
      if (selectedDeviceName && allowedDevices.includes(selectedDeviceName)) {
        targetDevice = selectedDeviceName;
      } else {
        // Fall back to first device
        targetDevice = allowedDevices[0];
      }
    }

    // Verify the target device is in the user's allowed devices
    if (!allowedDevices.includes(targetDevice)) {
      return { success: false, error: 'Device not found in user devices' };
    }

    // Get location from the target device
    const { data, error } = await supabase
      .from('device_management')
      .select('location')
      .eq('device', targetDevice)
      .maybeSingle();

    if (error) {
      console.error('❌ Error fetching user location:', error);
      return { success: false, error: error.message };
    }

    if (!data || !data.location) {
      return { success: true }; // No location set
    }

    // Parse location - could be "City, State, Country" format or JSON
    let city = '';
    let state = '';
    let country = '';

    if (typeof data.location === 'string') {
      try {
        const parsed = JSON.parse(data.location);
        if (typeof parsed === 'object') {
          city = parsed.city || parsed.City || '';
          state = parsed.state || parsed.State || '';
          country = parsed.country || parsed.Country || '';
        }
      } catch {
        const parts = data.location.split(',').map(p => p.trim());
        if (parts.length >= 1) city = parts[0];
        if (parts.length >= 2) state = parts[1];
        if (parts.length >= 3) country = parts[2];
      }
    }

    return { success: true, city, state, country };
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`;
    console.error('❌ getUserLocation exception:', err);
    return { success: false, error: errorMsg };
  }
}

/**
 * Save user's location (city/state) to device_management table
 * Saves to all of the user's devices
 */
export async function saveUserLocation(city: string, state: string, country: string = '', deviceName?: string): Promise<{ success: boolean; error?: string }> {
  try {
    // Get current user
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, error: 'User not authenticated' };
    }

    // Get user profile to find their devices
    const profile = await getCurrentUserProfile();
    const allowedDevices: string[] = profile?.device ?? [];

    if (!allowedDevices || allowedDevices.length === 0) {
      return { success: false, error: 'No devices found. Please register a device first.' };
    }

    // Format location as "City, State, Country"
    const locationString = [city.trim(), state.trim(), country.trim()].filter(Boolean).join(', ') || null;

    // Update only the specified device, or all devices if none specified
    const query = supabase.from('device_management').update({ location: locationString });
    const { error } = deviceName && allowedDevices.includes(deviceName)
      ? await query.eq('device', deviceName)
      : await query.in('device', allowedDevices);

    if (error) {
      console.error('❌ Error saving user location:', error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`;
    console.error('❌ saveUserLocation exception:', err);
    return { success: false, error: errorMsg };
  }
}

/**
 * Get user's site name from device_management table
 * Gets site name from the specified device, or the first device if not specified
 * @param deviceName - Optional device name to get site name from. If not provided, uses selectedDeviceName from localStorage or first device
 */
export async function getUserSiteName(deviceName?: string): Promise<{ success: boolean; site_name?: string; error?: string }> {
  try {
    // Get current user
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, error: 'User not authenticated' };
    }

    // Get user profile to find their devices
    const profile = await getCurrentUserProfile();
    const allowedDevices: string[] = profile?.device ?? [];

    if (!allowedDevices || allowedDevices.length === 0) {
      return { success: true }; // No devices, no site name
    }

    // Determine which device to use: provided deviceName, selectedDeviceName from localStorage, or first device
    let targetDevice = deviceName;
    if (!targetDevice) {
      // Try to get from localStorage (currently selected device)
      const selectedDeviceName = typeof window !== 'undefined' ? localStorage.getItem(STORAGE_KEYS.SELECTED_DEVICE_NAME) : null;
      if (selectedDeviceName && allowedDevices.includes(selectedDeviceName)) {
        targetDevice = selectedDeviceName;
      } else {
        // Fall back to first device
        targetDevice = allowedDevices[0];
      }
    }

    // Verify the target device is in the user's allowed devices
    if (!allowedDevices.includes(targetDevice)) {
      return { success: false, error: 'Device not found in user devices' };
    }

    // Get site name from the target device
    const { data, error } = await supabase
      .from('device_management')
      .select('site_name')
      .eq('device', targetDevice)
      .maybeSingle();

    if (error) {
      console.error('❌ Error fetching user site name:', error);
      return { success: false, error: error.message };
    }

    if (!data || !data.site_name) {
      return { success: true }; // No site name set
    }

    return { success: true, site_name: data.site_name };
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`;
    console.error('❌ getUserSiteName exception:', err);
    return { success: false, error: errorMsg };
  }
}

/**
 * Save user's site name to device_management table
 * Saves to all of the user's devices
 */
export async function saveUserSiteName(siteName: string, deviceName?: string): Promise<{ success: boolean; error?: string }> {
  try {
    // Get current user
    const { data: { user } } = await supabase.auth.getUser();
    if (!user) {
      return { success: false, error: 'User not authenticated' };
    }

    // Get user profile to find their devices
    const profile = await getCurrentUserProfile();
    const allowedDevices: string[] = profile?.device ?? [];

    if (!allowedDevices || allowedDevices.length === 0) {
      return { success: false, error: 'No devices found. Please register a device first.' };
    }

    // Trim and use null if empty
    const siteNameString = siteName.trim() || null;

    // Update only the specified device, or all devices if none specified
    const query = supabase.from('device_management').update({ site_name: siteNameString });
    const { error } = deviceName && allowedDevices.includes(deviceName)
      ? await query.eq('device', deviceName)
      : await query.in('device', allowedDevices);

    if (error) {
      console.error('❌ Error saving user site name:', error);
      return { success: false, error: error.message };
    }

    return { success: true };
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`;
    console.error('❌ saveUserSiteName exception:', err);
    return { success: false, error: errorMsg };
  }
}

/**
 * Get device auto_dosing and ec_target from device_management table
 */
export async function getDeviceAutoDosingConfig(deviceName: string): Promise<{ success: boolean; auto_dosing?: boolean; ec_target?: number; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('device_management')
      .select('auto_dosing, ec_target')
      .eq('device', deviceName)
      .maybeSingle()

    if (error) {
      console.error('❌ Error fetching device auto_dosing config:', error)
      return { success: false, error: error.message }
    }

    if (data) {
      return { 
        success: true, 
        auto_dosing: data.auto_dosing ?? false,
        ec_target: data.ec_target ?? undefined
      }
    }

    return { success: true } // No device found, use defaults
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error('❌ getDeviceAutoDosingConfig exception:', err)
    return { success: false, error: errorMsg }
  }
}

export async function getTasmotaPlugConfig(deviceName: string): Promise<{ success: boolean; tasmota_plug_enabled?: boolean; tasmota_plug_topic?: string | null; tasmota_plug_mode?: 'refill' | 'fertigate' | 'custom'; tasmota_plug_name?: string | null; tasmota_plug_host?: string | null; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('device_management')
      .select('tasmota_plug_enabled, tasmota_plug_topic, tasmota_plug_mode, tasmota_plug_name, tasmota_plug_host')
      .eq('device', deviceName)
      .maybeSingle()

    if (error) return { success: false, error: error.message }
    if (data) return {
      success: true,
      tasmota_plug_enabled: data.tasmota_plug_enabled ?? false,
      tasmota_plug_topic: data.tasmota_plug_topic ?? null,
      tasmota_plug_mode: (data.tasmota_plug_mode ?? 'custom') as 'refill' | 'fertigate' | 'custom',
      tasmota_plug_name: data.tasmota_plug_name ?? null,
      tasmota_plug_host: data.tasmota_plug_host ?? null,
    }
    return { success: true, tasmota_plug_enabled: false, tasmota_plug_mode: 'custom' }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
}

export async function saveTasmotaPlugConfig(deviceName: string, enabled: boolean, topic: string | null): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase
      .from('device_management')
      .update({ tasmota_plug_enabled: enabled, tasmota_plug_topic: topic })
      .eq('device', deviceName)

    if (error) return { success: false, error: error.message }
    return { success: true }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
}

export function saveTasmotaPlugMode(deviceName: string, mode: 'refill' | 'fertigate' | 'custom'): Promise<{ success: boolean; error?: string }> {
  return updateDeviceManagement(deviceName, { tasmota_plug_mode: mode }, 'saveTasmotaPlugMode')
}

export function saveTasmotaPlugName(deviceName: string, name: string | null): Promise<{ success: boolean; error?: string }> {
  return updateDeviceManagement(deviceName, { tasmota_plug_name: name }, 'saveTasmotaPlugName')
}

// tasmota_plug_host: when set (LAN IP, or an mDNS hostname for single-AP sites), the
// controller drives the R3 plug over local HTTP instead of MQTT. Empty/null => MQTT.
export function saveTasmotaPlugHost(deviceName: string, host: string | null): Promise<{ success: boolean; error?: string }> {
  return updateDeviceManagement(deviceName, { tasmota_plug_host: host }, 'saveTasmotaPlugHost')
}

// Shared helper: update a row in device_management by device name
async function updateDeviceManagement(
  deviceName: string,
  payload: Record<string, unknown>,
  context: string
): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase
      .from('device_management')
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq('device', deviceName)

    if (error) {
      console.error(`❌ Error saving ${context}:`, error)
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error(`❌ ${context} exception:`, err)
    return { success: false, error: errorMsg }
  }
}

/**
 * Save device auto_dosing and ec_target to device_management table
 */
export function saveDeviceAutoDosingConfig(deviceName: string, auto_dosing: boolean, ec_target?: number): Promise<{ success: boolean; error?: string }> {
  const payload: Record<string, unknown> = { auto_dosing }
  if (ec_target !== undefined) payload.ec_target = ec_target
  return updateDeviceManagement(deviceName, payload, 'device auto_dosing config')
}

/**
 * Get device dosing_time from device_management table
 */
export async function getDeviceDosingTime(deviceName: string): Promise<{ success: boolean; dosing_time?: number; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('device_management')
      .select('dosing_time')
      .eq('device', deviceName)
      .maybeSingle()

    if (error) {
      console.error('❌ Error fetching device dosing_time:', error)
      return { success: false, error: error.message }
    }

    if (data) {
      return { 
        success: true, 
        dosing_time: data.dosing_time ?? undefined
      }
    }

    return { success: true } // No device found, use defaults
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error('❌ getDeviceDosingTime exception:', err)
    return { success: false, error: errorMsg }
  }
}

/**
 * Save device dosing_time to device_management table
 */
export function saveDeviceDosingTime(deviceName: string, dosing_time: number): Promise<{ success: boolean; error?: string }> {
  return updateDeviceManagement(deviceName, { dosing_time }, 'device dosing_time')
}

/**
 * Get device mixing_pump from device_management table
 */
export async function getDeviceMixingPump(deviceName: string): Promise<{ success: boolean; mixing_pump?: boolean; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('device_management')
      .select('mixing_pump')
      .eq('device', deviceName)
      .maybeSingle()

    if (error) {
      console.error('❌ Error fetching device mixing_pump:', error)
      return { success: false, error: error.message }
    }

    if (data) {
      return { 
        success: true, 
        mixing_pump: data.mixing_pump ?? undefined
      }
    }

    return { success: true } // No device found, use defaults
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error('❌ getDeviceMixingPump exception:', err)
    return { success: false, error: errorMsg }
  }
}

/**
 * Save device mixing_pump to device_management table
 */
export function saveDeviceMixingPump(deviceName: string, mixing_pump: boolean): Promise<{ success: boolean; error?: string }> {
  return updateDeviceManagement(deviceName, { mixing_pump }, 'device mixing_pump')
}

/**
 * Get device smart_dosing from device_management table
 */
export async function getDeviceSmartDosing(deviceName: string): Promise<{ success: boolean; smart_dosing?: boolean; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('device_management')
      .select('smart_dosing')
      .eq('device', deviceName)
      .maybeSingle()

    if (error) {
      console.error('❌ Error fetching device smart_dosing:', error)
      return { success: false, error: error.message }
    }

    if (data) {
      return { success: true, smart_dosing: data.smart_dosing ?? false }
    }

    return { success: true, smart_dosing: false }
  } catch (err: any) {
    console.error('❌ getDeviceSmartDosing exception:', err)
    return { success: false, error: `Exception: ${err?.message || String(err)}` }
  }
}

/**
 * Save device smart_dosing to device_management table
 */
export function saveDeviceSmartDosing(deviceName: string, smart_dosing: boolean): Promise<{ success: boolean; error?: string }> {
  return updateDeviceManagement(deviceName, { smart_dosing }, 'device smart_dosing')
}

/**
 * Get device min_wl_dosing from device_management table (value in mm, 0 = disabled)
 */
export async function getDeviceMinWlDosing(deviceName: string): Promise<{ success: boolean; min_wl_dosing?: number; error?: string }> {
  try {
    const { data, error } = await supabase
      .from('device_management')
      .select('min_wl_dosing')
      .eq('device', deviceName)
      .maybeSingle()
    if (error) {
      console.error('❌ Error fetching device min_wl_dosing:', error)
      return { success: false, error: error.message }
    }
    return { success: true, min_wl_dosing: data?.min_wl_dosing ?? 0 }
  } catch (err) {
    return { success: false, error: String(err) }
  }
}

/**
 * Save device min_wl_dosing to device_management table (value in mm, 0 = disabled)
 */
export function saveDeviceMinWlDosing(deviceName: string, min_wl_dosing: number): Promise<{ success: boolean; error?: string }> {
  return updateDeviceManagement(deviceName, { min_wl_dosing }, 'device min_wl_dosing')
}

/**
 * Fetch Water Level sensor configuration (tank max) from sensor_config table
 */
export async function getWaterLevelConfig(deviceName: string, sensorId?: string): Promise<{ success: boolean; tankMax?: number; tankCapacityLitres?: number; error?: string }> {
  try {
    // Get device sensors to find Water Level sensor_id
    const sensors = await getDeviceSensorInfo(deviceName)

    if (!sensors || sensors.length === 0) {
      return { success: false, error: `No sensors found for device: ${deviceName}` }
    }

    // Find Water Level sensor — a specific one when sensorId is given (multi-tank
    // devices), otherwise the first wl_* match (single-tank default, unchanged).
    const wlSensor = sensorId
      ? sensors.find(s => s.sensor_id === sensorId)
      : sensors.find(s => s.sensor_id.startsWith('wl_'))
    if (!wlSensor) {
      return { success: false, error: `Water Level sensor not found for device: ${deviceName}` }
    }

    // Fetch config
    const { data, error } = await supabase
      .from('sensor_config')
      .select('min_thres, max_thres')
      .eq('device', deviceName)
      .eq('sensor_id', wlSensor.sensor_id)
      .maybeSingle()

    if (error) {
      console.error('❌ Error fetching Water Level config:', error)
      return { success: false, error: error.message }
    }

    if (data) {
      return {
        success: true,
        tankMax: data.max_thres ?? undefined,
        tankCapacityLitres: data.min_thres ?? undefined,
      }
    }

    return { success: true } // No config found, use defaults
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error('❌ getWaterLevelConfig exception:', err)
    return { success: false, error: errorMsg }
  }
}

// History24hData interface is defined at the top of the file (line 29)

/**
 * Fetch EC history data from history_24h table
 * This calls a database RPC function that executes the complex timezone-aware query
 * 
 * Note: You need to create a database function named 'get_ec_history' in Supabase:
 * 
 * CREATE OR REPLACE FUNCTION get_ec_history(p_device text, p_sensor_id text)
 * RETURNS TABLE (
 *   device text,
 *   sensor_id text,
 *   value numeric,
 *   linechart jsonb,
 *   local_ts timestamp with time zone
 * ) AS $$
 * with t as (
 *   select
 *     (
 *       date_trunc('minute', (now() at time zone 'Asia/Kuala_Lumpur'))
 *       - make_interval(mins => (extract(minute from (now() at time zone 'Asia/Kuala_Lumpur'))::int % 30))
 *     ) as last_slot_local
 * )
 * select
 *   h.device,
 *   h.sensor_id,
 *   h.value,
 *   h.linechart,
 *   (h.updated_at at time zone 'Asia/Kuala_Lumpur') as local_ts
 * from public.history_24h h, t
 * where h.sensor_id like p_sensor_id
 *   and h.device = p_device
 *   and (h.updated_at at time zone 'Asia/Kuala_Lumpur')
 *         between t.last_slot_local - interval '12 hours'
 *             and t.last_slot_local
 * order by local_ts;
 * $$ LANGUAGE sql;
 */
export async function fetchECHistory(deviceName: string, sensorId: string = 'ec_03', hours: number = 12): Promise<{ success: boolean; data?: History24hData[]; error?: string }> {
  return await fetchECHistoryFallback(deviceName, sensorId, hours)
}

/**
 * Fallback function to fetch EC history using simpler query builder
 * This is used if the RPC function doesn't exist
 */
async function fetchECHistoryFallback(deviceName: string, sensorId: string, hours: number): Promise<{ success: boolean; data?: History24hData[]; error?: string }> {
  try {
    const cutoff = new Date()
    cutoff.setHours(cutoff.getHours() - hours)

    const { data, error } = await supabase
      .from('sensor_metrics')
      .select('device, sensor_id, value, updated_at')
      .eq('device', deviceName)
      .eq('sensor_id', sensorId)
      .gte('updated_at', cutoff.toISOString())
      .order('updated_at', { ascending: true })

    if (error) {
      console.error('❌ Error fetching EC history:', error)
      return { success: false, error: error.message }
    }

    const transformedData: History24hData[] = (data || []).map(item => ({
      device: item.device,
      sensor_id: item.sensor_id,
      value: item.value,
      linechart: null,
      local_ts: item.updated_at
    }))

    return { success: true, data: transformedData }
  } catch (err: any) {
    console.error('❌ fetchECHistoryFallback exception:', err)
    return { success: false, error: `Exception: ${err?.message || String(err)}` }
  }
}

/**
 * Per-day EC stability % for a calendar month, read from the analytics_daily_stats
 * rollup. Stability = readings within ±0.1 of the EC target that was active at
 * each reading's true capture time / total readings × 100 (target reconstructed
 * from activity_log's "EC target updated to X" history, else the device's
 * current ec_target). ecMin/ecMax are required by the RPC signature but unused
 * by it — the band is applied server-side in refresh_analytics_daily_stats().
 * Dates are KL local (UTC+8). Returns only days that have at least one reading.
 */
export async function fetchECStabilityHeatmap(
  device: string,
  year: number,
  month: number,         // 1-indexed
  ecSensorIds: string[],
  ecMin: number,         // mS/cm, unused by the RPC (see above)
  ecMax: number          // mS/cm, unused by the RPC (see above)
): Promise<{ date: string; stability_pct: number }[]> {
  if (!device || ecSensorIds.length === 0) return []
  const startUTC = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(year, month, 0, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_ec_stability_heatmap', {
    p_device:        device,
    p_sensor_ids:    ecSensorIds,
    p_start_utc:     startUTC.toISOString(),
    p_end_utc:       endUTC.toISOString(),
    p_fallback_min:  ecMin,
    p_fallback_max:  ecMax,
  })
  if (error || !data) return []
  return (data as { date: string; stability_pct: number }[])
    .sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * The EC target that was actually active at the end of the given KL-local
 * day, reconstructed from activity_log's "EC target updated to X" history.
 * Returns null if the device has no logged target change at or before that
 * day (caller should fall back to the device's current target).
 */
export async function getEffectiveECTarget(
  device: string,
  date: string,           // 'YYYY-MM-DD' KL local
): Promise<number | null> {
  if (!device) return null
  const [yr, mo, da] = date.split('-').map(Number)
  const dayEndUTC = new Date(Date.UTC(yr, mo - 1, da, 15, 59, 59))
  const { data, error } = await supabase
    .from('activity_log')
    .select('detail')
    .eq('device', device)
    .eq('category', 'config')
    .like('action', 'EC target updated to %')
    .lte('created_at', dayEndUTC.toISOString())
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error || !data?.detail) return null
  const { target } = data.detail as { target?: number }
  return typeof target === 'number' ? target : null
}

/**
 * Dosing frequency heatmap — count of relay01 ON events per day (KL UTC+8).
 * Returns stability_pct = raw dose count (not normalised) so callers can
 * choose their own colour scale.
 */
export async function fetchDosingFrequencyHeatmap(
  device: string,
  year:   number,
  month:  number,
): Promise<{ date: string; stability_pct: number }[]> {
  if (!device) return []
  const startUTC = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(year, month, 0, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_dosing_heatmap', {
    p_device:    device,
    p_start_utc: startUTC.toISOString(),
    p_end_utc:   endUTC.toISOString(),
  })
  if (error || !data) return []
  return (data as { date: string; stability_pct: number }[])
    .sort((a, b) => a.date.localeCompare(b.date))
}

/**
 * Water usage heatmap — litres consumed per day (KL UTC+8).
 * Returns stability_pct = litres consumed (integer) so the Analytics card
 * can colour and label cells directly without further conversion.
 * Returns an empty array if the device has no WL sensor with tank config.
 */
export async function fetchWaterUsageHeatmap(
  device: string,
  year:   number,
  month:  number,
): Promise<{ date: string; stability_pct: number }[]> {
  if (!device) return []
  const startUTC = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(year, month, 0, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_water_usage_heatmap', {
    p_device:    device,
    p_start_utc: startUTC.toISOString(),
    p_end_utc:   endUTC.toISOString(),
  })
  if (error || !data) return []
  return (data as { date: string; stability_pct: number }[])
    .sort((a, b) => a.date.localeCompare(b.date))
}

export const DEFAULT_CROP_COUNT = 1000

const cropMonthStart = (year: number, month: number) => `${year}-${String(month).padStart(2, '0')}-01`

// Crops for a month: that month's row, else the latest earlier month's, else DEFAULT_CROP_COUNT.
// Throws on a query error so callers never mistake a failed lookup for the default.
export async function getCropCount(device: string, year: number, month: number): Promise<number> {
  const { data, error } = await supabase
    .from('device_crop_count')
    .select('crops')
    .eq('device', device)
    .lte('month', cropMonthStart(year, month))
    .order('month', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) { console.error('❌ getCropCount:', error); throw new Error(error.message) }
  return data?.crops ?? DEFAULT_CROP_COUNT
}

export async function saveCropCount(
  device: string,
  year: number,
  month: number,
  crops: number
): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase
    .from('device_crop_count')
    .upsert({ device, month: cropMonthStart(year, month), crops, updated_at: new Date().toISOString() }, { onConflict: 'device,month' })
  if (error) { console.error('❌ saveCropCount:', error); return { success: false, error: error.message } }
  return { success: true }
}

// Daily litres per crop: water usage divided by that month's crop count.
export async function fetchWaterPerCropHeatmap(
  device: string,
  year:   number,
  month:  number,
): Promise<{ date: string; stability_pct: number }[]> {
  const [days, crops] = await Promise.all([fetchWaterUsageHeatmap(device, year, month), getCropCount(device, year, month)])
  return days.map(d => ({ date: d.date, stability_pct: Math.round((d.stability_pct / crops) * 1000) / 1000 }))
}

export async function fetchDayWLDetail(
  device:     string,
  date:       string,   // 'YYYY-MM-DD' KL local
  wlSensorId: string,
): Promise<{ time: number; value: number }[]> {
  if (!device || !wlSensorId) return []
  const [yr, mo, da] = date.split('-').map(Number)
  const startUTC = new Date(Date.UTC(yr, mo - 1, da) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(yr, mo - 1, da, 15, 59, 59))
  const { data, error } = await supabase
    .from('sensor_metrics')
    .select('value, updated_at')
    .eq('device', device)
    .eq('sensor_id', wlSensorId)
    .gte('updated_at', startUTC.toISOString())
    .lte('updated_at', endUTC.toISOString())
    .order('updated_at', { ascending: true })
  if (error || !data) return []
  return data
    .map(row => ({
      time:  new Date(row.updated_at).getTime(),
      value: parseMetricVal(row.value),
    }))
    .filter(r => !isNaN(r.value))
}

/**
 * Day-level EC readings for the drill-down chart, keyed to each reading's
 * true capture time (recorded_at, falling back to updated_at) rather than
 * insert time — a reading buffered offline and backfilled days later still
 * lands on the day it actually happened.
 */
export async function fetchDayECDetail(
  device: string,
  date: string,         // 'YYYY-MM-DD' KL local
  ecSensorIds: string[],
): Promise<{ time: number; value: number }[]> {
  if (!device || ecSensorIds.length === 0) return []
  const [yr, mo, da] = date.split('-').map(Number)
  const startUTC = new Date(Date.UTC(yr, mo - 1, da) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(yr, mo - 1, da, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_ec_day_detail', {
    p_device:         device,
    p_sensor_ids:     ecSensorIds,
    p_day_start_utc:  startUTC.toISOString(),
    p_day_end_utc:    endUTC.toISOString(),
  })
  if (error || !data) return []
  return (data as { effective_time: string; value: number }[])
    .map(row => ({
      time:  new Date(row.effective_time).getTime(),
      value: typeof row.value === 'number' ? row.value : parseFloat(row.value as unknown as string),
    }))
    .filter(r => !isNaN(r.value))
}

// ─── VPD heatmap + day detail ─────────────────────────────────────────────────

const VPD_OPTIMAL_MIN = 0.4  // kPa
const VPD_OPTIMAL_MAX = 1.6  // kPa

function computeVPD(tempC: number, rhPct: number): number {
  const svp = 0.6108 * Math.exp((17.27 * tempC) / (tempC + 237.3))
  return svp * (1 - rhPct / 100)
}

function parseMetricVal(raw: unknown): number {
  return typeof raw === 'number' ? raw : parseFloat(raw as string)
}

export async function fetchVPDHeatmap(
  device:     string,
  year:       number,
  month:      number,
  atSensorId: string,
  ahSensorId: string,
): Promise<{ date: string; stability_pct: number }[]> {
  if (!device) return []
  const startUTC = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(year, month, 0, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_vpd_heatmap', {
    p_device:    device,
    p_at_sensor: atSensorId,
    p_ah_sensor: ahSensorId,
    p_start_utc: startUTC.toISOString(),
    p_end_utc:   endUTC.toISOString(),
    p_vpd_min:   VPD_OPTIMAL_MIN,
    p_vpd_max:   VPD_OPTIMAL_MAX,
  })
  if (error || !data) return []
  return (data as { date: string; stability_pct: number }[])
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function fetchDayVPDDetail(
  device:     string,
  date:       string,   // 'YYYY-MM-DD' KL local
  atSensorId: string,
  ahSensorId: string,
): Promise<{ time: number; value: number }[]> {
  if (!device) return []

  const [yr, mo, da] = date.split('-').map(Number)
  const startUTC = new Date(Date.UTC(yr, mo - 1, da) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(yr, mo - 1, da, 15, 59, 59))

  const [{ data: atData }, { data: ahData }] = await Promise.all([
    supabase
      .from('sensor_metrics')
      .select('value, updated_at')
      .eq('device', device)
      .eq('sensor_id', atSensorId)
      .gte('updated_at', startUTC.toISOString())
      .lte('updated_at', endUTC.toISOString())
      .order('updated_at', { ascending: true }),
    supabase
      .from('sensor_metrics')
      .select('value, updated_at')
      .eq('device', device)
      .eq('sensor_id', ahSensorId)
      .gte('updated_at', startUTC.toISOString())
      .lte('updated_at', endUTC.toISOString())
      .order('updated_at', { ascending: true }),
  ])

  if (!atData?.length || !ahData?.length) return []

  const BUCKET_MS = 5 * 60 * 1000

  const tempByBucket = new Map<number, number>()
  for (const row of atData) {
    const bkt = Math.floor(new Date(row.updated_at).getTime() / BUCKET_MS)
    const val = parseMetricVal(row.value)
    if (!isNaN(val)) tempByBucket.set(bkt, val)
  }

  const result: { time: number; value: number }[] = []
  for (const row of ahData) {
    const bkt   = Math.floor(new Date(row.updated_at).getTime() / BUCKET_MS)
    const rh    = parseMetricVal(row.value)
    const tempC = tempByBucket.get(bkt)
    if (isNaN(rh) || tempC === undefined) continue
    result.push({ time: bkt * BUCKET_MS, value: computeVPD(tempC, rh) })
  }

  return result.sort((a, b) => a.time - b.time)
}

// ─── Water Temperature heatmap + day detail ──────────────────────────────────

const WATER_TEMP_OPT_MIN = 24  // °C — optimal hydroponic range
const WATER_TEMP_OPT_MAX = 29  // °C

export async function fetchWaterTempHeatmap(
  device:     string,
  year:       number,
  month:      number,
  wtSensorId: string,
): Promise<{ date: string; stability_pct: number }[]> {
  if (!device) return []
  const startUTC = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(year, month, 0, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_stability_heatmap', {
    p_device:     device,
    p_sensor_ids: [wtSensorId],
    p_start_utc:  startUTC.toISOString(),
    p_end_utc:    endUTC.toISOString(),
    p_min:        WATER_TEMP_OPT_MIN,
    p_max:        WATER_TEMP_OPT_MAX,
  })
  if (error || !data) return []
  return (data as { date: string; stability_pct: number }[])
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function fetchDayWaterTempDetail(
  device:     string,
  date:       string,   // 'YYYY-MM-DD' KL local
  wtSensorId: string,
): Promise<{ time: number; value: number }[]> {
  if (!device || !wtSensorId) return []
  const [yr, mo, da] = date.split('-').map(Number)
  const startUTC = new Date(Date.UTC(yr, mo - 1, da) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(yr, mo - 1, da, 15, 59, 59))
  const { data, error } = await supabase
    .from('sensor_metrics')
    .select('value, updated_at')
    .eq('device', device)
    .eq('sensor_id', wtSensorId)
    .gte('updated_at', startUTC.toISOString())
    .lte('updated_at', endUTC.toISOString())
    .order('updated_at', { ascending: true })
  if (error || !data) return []
  return data
    .map(row => ({
      time:  new Date(row.updated_at).getTime(),
      value: parseMetricVal(row.value),
    }))
    .filter(r => !isNaN(r.value))
}

// ─── Lux (light-hours) heatmap + day detail ──────────────────────────────────

const LUX_THRESHOLD = 5000   // lux — readings ≥ this count as "adequate light"

export async function fetchLuxHeatmap(
  device:     string,
  year:       number,
  month:      number,
  alSensorId: string,
): Promise<{ date: string; stability_pct: number }[]> {
  if (!device) return []
  const startUTC = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(year, month, 0, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_stability_heatmap', {
    p_device:     device,
    p_sensor_ids: [alSensorId],
    p_start_utc:  startUTC.toISOString(),
    p_end_utc:    endUTC.toISOString(),
    p_min:        LUX_THRESHOLD,
    p_max:        1000000,   // no meaningful upper bound; well above sensor max (65535)
  })
  if (error || !data) return []
  return (data as { date: string; stability_pct: number }[])
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function fetchDayLuxDetail(
  device:     string,
  date:       string,   // 'YYYY-MM-DD' KL local
  alSensorId: string,
): Promise<{ time: number; value: number }[]> {
  if (!device || !alSensorId) return []
  const [yr, mo, da] = date.split('-').map(Number)
  const startUTC = new Date(Date.UTC(yr, mo - 1, da) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(yr, mo - 1, da, 15, 59, 59))
  const { data, error } = await supabase
    .from('sensor_metrics')
    .select('value, updated_at')
    .eq('device', device)
    .eq('sensor_id', alSensorId)
    .gte('updated_at', startUTC.toISOString())
    .lte('updated_at', endUTC.toISOString())
    .order('updated_at', { ascending: true })
  if (error || !data) return []
  return data
    .map(row => ({
      time:  new Date(row.updated_at).getTime(),
      value: parseMetricVal(row.value),
    }))
    .filter(r => !isNaN(r.value))
}

// ─── Air Quality (PM2.5) heatmap + day detail ────────────────────────────────

const AQI_PM25_GOOD_MAX = 9.0   // µg/m³ — EPA "Good" 24h breakpoint, matches AqiCard.tsx

export async function fetchAqiHeatmap(
  device:      string,
  year:        number,
  month:       number,
  pm25SensorId: string,
): Promise<{ date: string; stability_pct: number }[]> {
  if (!device) return []
  const startUTC = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(year, month, 0, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_stability_heatmap', {
    p_device:     device,
    p_sensor_ids: [pm25SensorId],
    p_start_utc:  startUTC.toISOString(),
    p_end_utc:    endUTC.toISOString(),
    p_min:        0,
    p_max:        AQI_PM25_GOOD_MAX,
  })
  if (error || !data) return []
  return (data as { date: string; stability_pct: number }[])
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function fetchDayAqiDetail(
  device:      string,
  date:        string,   // 'YYYY-MM-DD' KL local
  pm25SensorId: string,
): Promise<{ time: number; value: number }[]> {
  if (!device || !pm25SensorId) return []
  const [yr, mo, da] = date.split('-').map(Number)
  const startUTC = new Date(Date.UTC(yr, mo - 1, da) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(yr, mo - 1, da, 15, 59, 59))
  const { data, error } = await supabase
    .from('sensor_metrics')
    .select('value, updated_at')
    .eq('device', device)
    .eq('sensor_id', pm25SensorId)
    .gte('updated_at', startUTC.toISOString())
    .lte('updated_at', endUTC.toISOString())
    .order('updated_at', { ascending: true })
  if (error || !data) return []
  return data
    .map(row => ({
      time:  new Date(row.updated_at).getTime(),
      value: parseMetricVal(row.value),
    }))
    .filter(r => !isNaN(r.value))
}

// ─── Noise heatmap + day detail ───────────────────────────────────────────────

const NOISE_LOW_MAX = 50   // dB — matches NoiseCard.tsx's "Low" band

export async function fetchNoiseHeatmap(
  device:       string,
  year:         number,
  month:        number,
  noiseSensorId: string,
): Promise<{ date: string; stability_pct: number }[]> {
  if (!device) return []
  const startUTC = new Date(Date.UTC(year, month - 1, 1) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(year, month, 0, 15, 59, 59))
  const { data, error } = await supabase.rpc('get_stability_heatmap', {
    p_device:     device,
    p_sensor_ids: [noiseSensorId],
    p_start_utc:  startUTC.toISOString(),
    p_end_utc:    endUTC.toISOString(),
    p_min:        0,
    p_max:        NOISE_LOW_MAX,
  })
  if (error || !data) return []
  return (data as { date: string; stability_pct: number }[])
    .sort((a, b) => a.date.localeCompare(b.date))
}

export async function fetchDayNoiseDetail(
  device:       string,
  date:         string,   // 'YYYY-MM-DD' KL local
  noiseSensorId: string,
): Promise<{ time: number; value: number }[]> {
  if (!device || !noiseSensorId) return []
  const [yr, mo, da] = date.split('-').map(Number)
  const startUTC = new Date(Date.UTC(yr, mo - 1, da) - 8 * 3600 * 1000)
  const endUTC   = new Date(Date.UTC(yr, mo - 1, da, 15, 59, 59))
  const { data, error } = await supabase
    .from('sensor_metrics')
    .select('value, updated_at')
    .eq('device', device)
    .eq('sensor_id', noiseSensorId)
    .gte('updated_at', startUTC.toISOString())
    .lte('updated_at', endUTC.toISOString())
    .order('updated_at', { ascending: true })
  if (error || !data) return []
  return data
    .map(row => ({
      time:  new Date(row.updated_at).getTime(),
      value: parseMetricVal(row.value),
    }))
    .filter(r => !isNaN(r.value))
}

export async function fetchWaterLevelHistory(
  deviceName: string,
  hours: number = 6,
  sensorId?: string
): Promise<{ success: boolean; data?: History24hData[]; sensorId?: string; error?: string }> {
  try {
    const cutoff = new Date()
    cutoff.setHours(cutoff.getHours() - hours)

    let query = supabase
      .from('sensor_metrics')
      .select('device, sensor_id, value, updated_at')
      .eq('device', deviceName)
      .gte('updated_at', cutoff.toISOString())
      .order('updated_at', { ascending: true })

    if (sensorId) {
      query = query.eq('sensor_id', sensorId)
    } else {
      query = query.like('sensor_id', 'wl_%')
    }

    const { data, error } = await query

    if (error) return { success: false, error: error.message }
    if (!data || data.length === 0) return { success: true, data: [], sensorId: undefined }

    // If no sensorId provided, pick the one with the most recent reading (old behaviour)
    let activeSensorId = sensorId ?? ''
    if (!sensorId) {
      const latestBySensor = new Map<string, string>()
      data.forEach(item => {
        const existing = latestBySensor.get(item.sensor_id)
        if (!existing || item.updated_at > existing) latestBySensor.set(item.sensor_id, item.updated_at)
      })
      let latestTime = ''
      latestBySensor.forEach((time, id) => { if (time > latestTime) { latestTime = time; activeSensorId = id } })
    }

    const transformedData: History24hData[] = data
      .filter(item => item.sensor_id === activeSensorId)
      .map(item => ({
        device: item.device,
        sensor_id: item.sensor_id,
        value: item.value,
        linechart: null,
        local_ts: item.updated_at,
      }))

    return { success: true, data: transformedData, sensorId: activeSensorId }
  } catch (err: any) {
    return { success: false, error: `Exception: ${err?.message || String(err)}` }
  }
}

export async function fetchAmbientHistory(
  deviceName: string,
  sensorId: string,
  hours: number = 6
): Promise<{ success: boolean; data?: History24hData[]; error?: string }> {
  try {
    const cutoff = new Date()
    cutoff.setHours(cutoff.getHours() - hours)

    const { data, error } = await supabase
      .from('sensor_metrics')
      .select('device, sensor_id, value, updated_at')
      .eq('device', deviceName)
      .eq('sensor_id', sensorId)
      .gte('updated_at', cutoff.toISOString())
      .order('updated_at', { ascending: true })

    if (error) {
      console.error('❌ fetchAmbientHistory error:', error)
      return { success: false, error: error.message }
    }

    const transformed: History24hData[] = (data || []).map(item => ({
      device: item.device,
      sensor_id: item.sensor_id,
      value: item.value,
      linechart: null,
      local_ts: item.updated_at,
    }))

    return { success: true, data: transformed }
  } catch (err: any) {
    console.error('❌ fetchAmbientHistory exception:', err)
    return { success: false, error: err?.message || String(err) }
  }
}

/**
 * Merges two paired sensor_metrics series (e.g. PM2.5+PM10, wind speed+direction)
 * that are uploaded together every cycle but land as separate rows a few seconds
 * apart (not the same updated_at) — pairs adjacent rows of different sensor_ids
 * within `toleranceMs` of each other after sorting, instead of requiring an exact
 * timestamp match (which was silently splitting every upload into two phantom
 * points, each with only one field populated).
 */
function mergePairedRows(
  rows: { sensor_id: string; value: number | string; updated_at: string }[],
  keyA: string,
  keyB: string,
  toleranceMs: number = 30000
): { timestamp: number; a: number | null; b: number | null }[] {
  const sorted = [...rows].sort((x, y) => new Date(x.updated_at).getTime() - new Date(y.updated_at).getTime())
  const toNum = (v: number | string) => typeof v === 'number' ? v : parseFloat(v)

  const points: { timestamp: number; a: number | null; b: number | null }[] = []
  let i = 0
  while (i < sorted.length) {
    const row = sorted[i]
    const ts = new Date(row.updated_at).getTime()
    const next = sorted[i + 1]
    if (next && next.sensor_id !== row.sensor_id && Math.abs(new Date(next.updated_at).getTime() - ts) <= toleranceMs) {
      const a = row.sensor_id === keyA ? toNum(row.value) : (next.sensor_id === keyA ? toNum(next.value) : null)
      const b = row.sensor_id === keyB ? toNum(row.value) : (next.sensor_id === keyB ? toNum(next.value) : null)
      points.push({ timestamp: ts, a, b })
      i += 2
    } else {
      points.push({
        timestamp: ts,
        a: row.sensor_id === keyA ? toNum(row.value) : null,
        b: row.sensor_id === keyB ? toNum(row.value) : null,
      })
      i += 1
    }
  }
  return points
}

export interface AqiPoint {
  timestamp: number
  pm25: number | null
  pm10: number | null
}

export async function fetchAqiHistory(
  deviceName: string,
  pm25SensorId: string,
  pm10SensorId: string,
  hours: number = 6
): Promise<{ success: boolean; data?: AqiPoint[]; error?: string }> {
  try {
    const cutoff = new Date()
    cutoff.setHours(cutoff.getHours() - hours)

    const { data, error } = await supabase
      .from('sensor_metrics')
      .select('sensor_id, value, updated_at')
      .eq('device', deviceName)
      .in('sensor_id', [pm25SensorId, pm10SensorId])
      .gte('updated_at', cutoff.toISOString())
      .order('updated_at', { ascending: true })

    if (error) return { success: false, error: error.message }

    const merged = mergePairedRows(data ?? [], pm25SensorId, pm10SensorId)
    const points: AqiPoint[] = merged.map(p => ({ timestamp: p.timestamp, pm25: p.a, pm10: p.b }))
    return { success: true, data: points }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
}

// Schedule types and functions
export interface RelaySchedule {
  id: number
  schedule_name: string
  device: string | null
  relay_id: string
  hour: number
  minute: number
  duration: number
  interval?: 'hourly' | 'daily' | null // Optional - can be removed from database
  repeat?: number | null // Optional - can be removed from database
  day?: string[] | null // Array of day codes: ['mon','tue',...]
  status: boolean
  created_at?: string
  updated_at?: string
}

export interface NewRelaySchedule {
  schedule_name: string
  device?: string | null
  relay_id: string
  hour: number
  minute: number
  duration: number
  interval?: 'hourly' | 'daily' | null // Optional - can be removed from database
  repeat?: number | null // Optional - can be removed from database
  day?: string[] // New day-of-week array (e.g. ['mon','tue'])
  status?: boolean
}

/**
 * Fetch all relay schedules from Supabase
 */
export async function fetchSchedules(deviceId?: string | null): Promise<RelaySchedule[]> {
  let query = supabase
    .from('relay_schedule')
    .select('*')
    .order('updated_at', { ascending: false });

  if (deviceId) {
    query = query.eq('device', deviceId);
  }

  const { data, error } = await query

  if (error) {
    console.error('❌ fetchSchedules error:', error)
    return []
  }
  return data as RelaySchedule[]
}

/**
 * Create a new relay schedule in Supabase
 */
export async function createSchedule(schedule: NewRelaySchedule): Promise<RelaySchedule | null> {
  // Build insert payload - include day if provided (database may need column update)
  const insertData: any = {
    schedule_name: schedule.schedule_name,
    device: schedule.device ?? null,
    relay_id: schedule.relay_id,
    hour: schedule.hour,
    minute: schedule.minute,
    duration: schedule.duration,
    status: schedule.status ?? true
  };
  
  // Add optional fields only if provided
  if (schedule.interval !== undefined) {
    insertData.interval = schedule.interval;
  }
  if (schedule.repeat !== undefined) {
    insertData.repeat = schedule.repeat;
  }
  if (schedule.day) {
    insertData.day = schedule.day;
  }
  
  const { data, error } = await supabase
    .from('relay_schedule')
    .insert([insertData])
    .select()
    .single()

  if (error) {
    console.error('❌ createSchedule error:', error);
    console.error('❌ Error details:', JSON.stringify(error, null, 2));
    return null
  }
  
  return data as RelaySchedule
}

/**
 * Delete a relay schedule from Supabase
 */
export async function deleteSchedule(id: number): Promise<boolean> {
  const { error } = await supabase
    .from('relay_schedule')
    .delete()
    .eq('id', id)

  if (error) {
    console.error('❌ deleteSchedule error:', error)
    return false
  }
  return true
}

/**
 * Update a relay schedule's enabled status
 */
export async function toggleScheduleEnabled(id: number, enabled: boolean): Promise<boolean> {
  const { error } = await supabase
    .from('relay_schedule')
    .update({ status: enabled, updated_at: new Date().toISOString() })
    .eq('id', id)

  if (error) {
    console.error('❌ toggleScheduleEnabled error:', error)
    return false
  }
  return true
}

/**
 * Update an existing relay schedule in Supabase
 */
export async function updateSchedule(id: number, schedule: Partial<NewRelaySchedule>): Promise<RelaySchedule | null> {
  // Build update payload
  const updateData: any = {};
  
  if (schedule.schedule_name !== undefined) updateData.schedule_name = schedule.schedule_name;
  if (schedule.device !== undefined) updateData.device = schedule.device;
  if (schedule.relay_id !== undefined) updateData.relay_id = schedule.relay_id;
  if (schedule.hour !== undefined) updateData.hour = schedule.hour;
  if (schedule.minute !== undefined) updateData.minute = schedule.minute;
  if (schedule.duration !== undefined) updateData.duration = schedule.duration;
  if (schedule.interval !== undefined) updateData.interval = schedule.interval;
  if (schedule.repeat !== undefined) updateData.repeat = schedule.repeat;
  if (schedule.status !== undefined) updateData.status = schedule.status;
  if (schedule.day !== undefined) updateData.day = schedule.day;
  
  updateData.updated_at = new Date().toISOString();
  
  const { data, error } = await supabase
    .from('relay_schedule')
    .update(updateData)
    .eq('id', id)
    .select()
    .single()

  if (error) {
    console.error('❌ updateSchedule error:', error);
    console.error('❌ Error details:', JSON.stringify(error, null, 2));
    return null
  }
  
  return data as RelaySchedule
}

/**
 * Disable schedules with specific relay_id for a device
 */
export async function disableSchedulesByRelay(deviceName: string, relayId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase
      .from('relay_schedule')
      .update({ status: false, updated_at: new Date().toISOString() })
      .eq('device', deviceName)
      .eq('relay_id', relayId)
      .eq('status', true)

    if (error) {
      console.error('❌ Error disabling schedules by relay:', error)
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (err: any) {
    const errorMsg = `Exception: ${err?.message || String(err)}`
    console.error('❌ disableSchedulesByRelay exception:', err)
    return { success: false, error: errorMsg }
  }
}

// =====================================================
// USER PROFILES & ROLES
// =====================================================

export interface UserProfile {
  id: string
  full_name: string | null
  role: 'admin' | 'user' | 'technical'
  avatar_url: string | null
  email?: string
  status?: 'active' | 'inactive' | 'suspended'
  device?: string[] | null
  state?: string | null
  city?: string | null
  created_at?: string
  updated_at?: string
  name?: string | null
  phone_number?: string | null
  email_alerts_enabled?: boolean
  telegram_chat_id?: number | null
}

/**
 * Get current user profile with role
 */
export async function getCurrentUserProfile(): Promise<UserProfile | null> {
  let user = null
  const { data: currentUser, error: getUserError } = await supabase.auth.getUser()
  if (!getUserError && currentUser?.user) {
    user = currentUser.user
  }

  if (!user) {
    const { data: { session }, error: sessionError } = await supabase.auth.getSession()
    if (!sessionError && session?.user) {
      user = session.user
    }
  }

  if (!user) {
    const { data: refreshData, error: refreshError } = await supabase.auth.refreshSession()
    if (refreshError) {
      console.error('❌ getCurrentUserProfile refresh error:', refreshError)
      return null
    }
    user = refreshData.session?.user ?? null
  }

  if (!user) return null

const normalizeProfile = (record: any): UserProfile => ({
  ...record,
  id: record.user_id ?? record.id ?? user.id,
  full_name: record.full_name ?? record.name ?? null,
  email: record.email ?? user.email,
})

  // Add a timestamp to prevent caching issues
  const queryByUserId = await supabase
    .from('user_profiles')
    .select('*')
    .eq('user_id', user.id)
    .maybeSingle()
    // Force fresh data by adding a cache-busting header if needed

  if (queryByUserId.error) {
    console.error('❌ getCurrentUserProfile error:', queryByUserId.error)
    return null
  }

  if (queryByUserId.data) {
    return normalizeProfile(queryByUserId.data)
  }

  const queryByEmail = await supabase
    .from('user_profiles')
    .select('*')
    .eq('email', user.email)
    .maybeSingle()

  if (queryByEmail.error) {
    console.error('❌ getCurrentUserProfile email lookup error:', queryByEmail.error)
    return null
  }

  if (queryByEmail.data) {
    const profile = normalizeProfile(queryByEmail.data)

    await supabase
      .from('user_profiles')
      .update({
        user_id: user.id,
        updated_at: new Date().toISOString()
    })
    .eq('email', user.email)

    return profile
  }

  const defaultProfile = {
    user_id: user.id,
    email: user.email,
    name: user.user_metadata?.full_name || user.email?.split('@')[0] || 'User',
    role: 'user',
    device: [],
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString()
  }

  const { data: insertedProfile, error: insertError } = await supabase
    .from('user_profiles')
    .insert(defaultProfile)
    .select('*')
    .single()

  if (insertError) {
    console.error('❌ Failed to create profile:', insertError)
    return null
  }

  return normalizeProfile(insertedProfile)
}

/**
 * Get all user profiles (admin only)
 */
export async function getAllUserProfiles(): Promise<UserProfile[]> {
  // Note: RPC function 'get_user_profiles_with_emails' doesn't exist in this database
  // Using direct query instead. If the RPC is added later, it can be re-enabled.
  
  // Query user profiles directly
  const { data: profiles, error } = await supabase
    .from('user_profiles')
    .select('*')
    .order('created_at', { ascending: false })
  
  if (error) {
    console.error('❌ getAllUserProfiles error:', error)
    return []
  }
  
  // Normalize: map user_id to id for consistency
  return (profiles || []).map((record: any) => ({
    ...record,
    id: record.user_id ?? record.id,
    full_name: record.full_name ?? record.name ?? null,
  })) as UserProfile[]
}

/**
 * Update user profile
 */
export async function updateUserProfile(userId: string, updates: Partial<UserProfile>): Promise<boolean> {
  // Build payload with only fields that exist in the database
  // Note: city and state may not exist in all database schemas
  const payload: Record<string, any> = {
    updated_at: new Date().toISOString()
  }

  // Handle full_name -> name mapping
  if (typeof updates.full_name !== 'undefined') {
    payload.name = updates.full_name
  }

  // Handle role update (column: role)
  if (typeof updates.role !== 'undefined') {
    payload.role = updates.role
  }

  // Only include city and state if they're provided (they may not exist in the table)
  // We'll try to update them, but if they fail, we'll continue with other fields
  if (typeof updates.city !== 'undefined') {
    payload.city = updates.city
  }
  
  if (typeof updates.state !== 'undefined') {
    payload.state = updates.state
  }

  if (typeof updates.phone_number !== 'undefined') {
    payload.phone_number = updates.phone_number
  }

  if (typeof updates.email_alerts_enabled !== 'undefined') {
    payload.email_alerts_enabled = updates.email_alerts_enabled
  }

  // Validate userId
  if (!userId || userId === 'undefined' || userId === 'null') {
    console.error('❌ updateUserProfile: Invalid userId:', userId)
    return false
  }

  // Try updating by user_id first (most common case)
  const { error, data } = await supabase
    .from('user_profiles')
    .update(payload)
    .eq('user_id', userId)
    .select()

  // If that fails, check the error type
  if (error) {
    // Check if error is due to missing columns (city/state)
    // PGRST204 = column not found error code
    const isColumnError = error.code === 'PGRST204' ||
      error.message?.includes("Could not find the 'city' column") ||
      error.message?.includes("Could not find the 'state' column")

    if (isColumnError) {
      // Remove potentially missing columns from payload and try again
      const payloadWithoutMissingColumns = { ...payload }
      delete payloadWithoutMissingColumns.city
      delete payloadWithoutMissingColumns.state

      // Retry with user_id
      const { error: retryError, data: retryData } = await supabase
        .from('user_profiles')
        .update(payloadWithoutMissingColumns)
        .eq('user_id', userId)
        .select()
      
      if (retryError) {
        console.error('❌ updateUserProfile error (retry failed):', retryError)
        return false
      }
    } else {
      // Check if error is about invalid UUID or user not found
      const isInvalidId = error.message?.includes('invalid input syntax for type uuid') ||
                          error.message?.includes('does not exist')
      
      if (isInvalidId) {
        console.error('❌ updateUserProfile error: Invalid userId or user not found:', error.message)
        return false
      }
      
      // For other errors, log and return false
      console.error('❌ updateUserProfile error:', error)
      return false
    }
  }

  return true
}

/**
 * Generate a short-lived, single-use token for linking the current user's
 * Telegram account. The telegram-webhook edge function consumes it via
 * /start <token> and writes telegram_chat_id server-side — see
 * docs/telegram-alarms.md.
 */
export async function createTelegramLinkToken(userId: string): Promise<string | null> {
  const token = crypto.randomUUID().replace(/-/g, '')
  const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString()

  const { error } = await supabase
    .from('telegram_link_tokens')
    .insert({ token, user_id: userId, expires_at: expiresAt })

  if (error) {
    console.error('❌ createTelegramLinkToken error:', error)
    return null
  }

  return token
}

/**
 * Unlink the current user's Telegram account. A BEFORE UPDATE trigger
 * (enforce_telegram_chat_id_service_role_only) rejects any client write to
 * telegram_chat_id — only a service-role session (the webhook's /start
 * handler) can set or clear it — so this goes through the unlink_telegram()
 * RPC instead, which runs as SECURITY DEFINER.
 */
export async function unlinkTelegram(): Promise<boolean> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    console.error('❌ unlinkTelegram error: no authenticated user')
    return false
  }

  const { error } = await supabase.rpc('unlink_telegram', { target_user_id: user.id })
  if (error) {
    console.error('❌ unlinkTelegram error:', error)
    return false
  }
  return true
}

/**
 * Devices the given user currently has alerts enabled for — one row per
 * (user_id, device) in device_alert_subscriptions means alerts are ON for
 * that device across every channel the user has available (email,
 * Telegram, and any future channel). No row = muted. Toggled via the bell
 * icon in the header's Device dialog.
 */
export async function getDeviceAlertsEnabled(userId: string): Promise<string[]> {
  const { data, error } = await supabase
    .from('device_alert_subscriptions')
    .select('device')
    .eq('user_id', userId)

  if (error) {
    console.error('❌ getDeviceAlertsEnabled error:', error)
    return []
  }

  return (data ?? []).map((row: { device: string }) => row.device)
}

/**
 * Turn alerts on/off for one device, across every channel. RLS rejects
 * devices outside the user's own user_profiles.device.
 */
export async function setDeviceAlertsEnabled(
  userId: string,
  device: string,
  enabled: boolean,
): Promise<boolean> {
  if (enabled) {
    const { error } = await supabase
      .from('device_alert_subscriptions')
      .insert({ user_id: userId, device })

    // 23505 = duplicate key — already enabled, not a real failure.
    if (error && error.code !== '23505') {
      console.error('❌ setDeviceAlertsEnabled insert error:', error)
      return false
    }
    return true
  }

  const { error } = await supabase
    .from('device_alert_subscriptions')
    .delete()
    .eq('user_id', userId)
    .eq('device', device)

  if (error) {
    console.error('❌ setDeviceAlertsEnabled delete error:', error)
    return false
  }
  return true
}

/**
 * Create new user with authentication and profile
 */
export async function createNewUser(userData: {
  full_name: string
  email: string
  password: string
  role: 'admin' | 'user' | 'technical'
  status: 'active' | 'inactive' | 'suspended'
}): Promise<boolean> {
  try {
    // Throwaway client: signUp on the shared client would replace the admin's session.
    // DB triggers create the profile row (always role 'user'), so no insert here (user_id is the PK).
    const tmp = createClient(supabaseUrl, supabaseAnonKey, { auth: { persistSession: false, autoRefreshToken: false } })
    const { data: authData, error: authError } = await tmp.auth.signUp({
      email: userData.email,
      password: userData.password,
      options: { data: { full_name: userData.full_name } }
    })

    if (authError || !authData.user) {
      console.error('❌ createNewUser auth error:', authError)
      return false
    }

    // Supabase hides duplicates: an already-registered email returns a fake user with no identities.
    if (!authData.user.identities?.length) {
      console.error('❌ createNewUser: email already registered')
      return false
    }

    // Elevate under the admin's session; RLS + prevent_role_self_escalation allow admins only.
    if (userData.role !== 'user') {
      const { data: updated, error: roleError } = await supabase
        .from('user_profiles')
        .update({ role: userData.role })
        .eq('user_id', authData.user.id)
        .select('user_id')
      if (roleError || !updated?.length) {
        console.error('❌ createNewUser role error:', roleError)
        return false
      }
    }

    return true
  } catch (error) {
    console.error('❌ createNewUser exception:', error)
    return false
  }
}

/**
 * Delete user (admin only)
 * Deletes both the user profile and the authentication user
 * The auth user is removed by the admin-only `delete_user_auth` RPC, which also archives
 * the user's helpdesk history into deleted_user_archive first
 */
export async function deleteUser(userId: string): Promise<boolean> {
  try {
    // The RPC goes first: it archives the user's helpdesk history, then deletes the auth user, and the
    // profile row follows by cascade. If it fails nothing has been deleted yet. (supabase.rpc resolves
    // with { error } rather than throwing, so check it.)
    const { error: authError } = await supabase.rpc('delete_user_auth', { user_id: userId })
    if (authError) {
      console.error('❌ deleteUser auth error:', authError)
      return false
    }

    // Normally a no-op by now (the cascade removed it); covers a profile row with no matching auth user
    const { error: profileError } = await supabase
      .from('user_profiles')
      .delete()
      .eq('user_id', userId)

    if (profileError) {
      console.error('❌ deleteUser profile error:', profileError)
      return false
    }

    return true
  } catch (error) {
    console.error('❌ deleteUser exception:', error)
    return false
  }
}

/**
 * Update user role (admin only)
 */
export async function updateUserRole(userId: string, role: 'admin' | 'user' | 'technical'): Promise<boolean> {
  const { error } = await supabase
    .from('user_profiles')
    .update({ role, updated_at: new Date().toISOString() })
    .eq('id', userId)

  if (error) {
    console.error('❌ updateUserRole error:', error)
    return false
  }
  return true
}

// =====================================================
// SENSOR MANAGEMENT (Dynamic Sensor Configuration)
// =====================================================

export interface DeviceSensor {
  id: string
  device_id: string
  device_mac: string
  device_name: string | null
  sensor_name: string
  sensor_type: string
  modbus_id: number
  modbus_function: number
  register_start: number
  register_count: number
  location: string | null
  status: 'active' | 'inactive' | 'maintenance' | 'deleted'
  installation_date: string
  last_reading_at: string | null
  config_json: Record<string, any> | null
  enabled: boolean
  created_at: string
  updated_at: string
  created_by: string | null
}

export interface SensorFormData {
  device_id: string
  device_name?: string
  sensor_name: string
  sensor_type: string
  modbus_id: number
  modbus_function: number
  register_start: number
  register_count: number
  location?: string
  status?: 'active' | 'inactive' | 'maintenance' | 'deleted'
  enabled?: boolean
  config_json?: Record<string, any> | null
}

/**
 * Get all sensors from sensor_management table
 */
export async function getAllSensors(): Promise<DeviceSensor[]> {
  const { data, error } = await supabase
    .from('sensor_management')
    .select('*')
    .order('device_id', { ascending: true })
    .order('modbus_id', { ascending: true })

  if (error) {
    console.error('❌ getAllSensors error:', error)
    return []
  }
  return data as DeviceSensor[]
}

/**
 * Get sensors for a specific device
 */
export async function getSensorsByDevice(deviceId: string): Promise<DeviceSensor[]> {
  const { data, error } = await supabase
    .from('sensor_management')
    .select('*')
    .eq('device_id', deviceId)
    .order('modbus_id', { ascending: true })

  if (error) {
    console.error('❌ getSensorsByDevice error:', error)
    return []
  }
  return data as DeviceSensor[]
}

/**
 * Get active sensors only
 */
export async function getActiveSensors(): Promise<DeviceSensor[]> {
  const { data, error } = await supabase
    .from('sensor_management')
    .select('*')
    .eq('status', 'active')
    .order('device_id', { ascending: true })
    .order('modbus_id', { ascending: true })

  if (error) {
    console.error('❌ getActiveSensors error:', error)
    return []
  }
  return data as DeviceSensor[]
}

/**
 * Get single sensor by ID
 */
export async function getSensorById(id: string): Promise<DeviceSensor | null> {
  const { data, error } = await supabase
    .from('sensor_management')
    .select('*')
    .eq('id', id)
    .single()

  if (error) {
    console.error('❌ getSensorById error:', error)
    return null
  }
  return data as DeviceSensor
}

/**
 * Create new sensor
 * Validates that modbus_id is unique per device
 */
export async function createSensor(sensor: SensorFormData): Promise<{ success: boolean; data?: DeviceSensor; error?: string }> {
  try {
    const { data: { user } } = await supabase.auth.getUser()

    const { data, error } = await supabase
      .from('sensor_management')
      .insert([{
        ...sensor,
        created_by: user?.id,
        installation_date: new Date().toISOString()
      }])
      .select()
      .single()

    if (error) {
      console.error('❌ createSensor error:', error)
      
      // Handle unique constraint violation
      if (error.code === '23505') {
        return { 
          success: false, 
          error: `A sensor with Modbus ID ${sensor.modbus_id} already exists on device ${sensor.device_id}` 
        }
      }
      
      return { success: false, error: error.message }
    }

    return { success: true, data: data as DeviceSensor }
  } catch (err) {
    console.error('❌ createSensor exception:', err)
    return { success: false, error: 'Failed to create sensor' }
  }
}

/**
 * Update existing sensor
 */
export async function updateSensor(id: string, updates: Partial<SensorFormData>): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase
      .from('sensor_management')
      .update({
        ...updates,
        updated_at: new Date().toISOString()
      })
      .eq('id', id)

    if (error) {
      console.error('❌ updateSensor error:', error)
      
      // Handle unique constraint violation
      if (error.code === '23505') {
        return { 
          success: false, 
          error: `A sensor with Modbus ID ${updates.modbus_id} already exists on this device` 
        }
      }
      
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (err) {
    console.error('❌ updateSensor exception:', err)
    return { success: false, error: 'Failed to update sensor' }
  }
}

/**
 * Delete sensor (hard delete)
 * For soft delete, use updateSensor with status: 'deleted'
 */
export async function deleteSensor(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    const { error } = await supabase
      .from('sensor_management')
      .delete()
      .eq('id', id)

    if (error) {
      console.error('❌ deleteSensor error:', error)
      return { success: false, error: error.message }
    }

    return { success: true }
  } catch (err) {
    console.error('❌ deleteSensor exception:', err)
    return { success: false, error: 'Failed to delete sensor' }
  }
}

// NOTE: getDeviceSensorConfig removed - RPC function 'get_device_config' not found/used

/**
 * Get unique device IDs from sensors
 */
export async function getUniqueDeviceIds(): Promise<string[]> {
  const { data, error } = await supabase
    .from('sensor_management')
    .select('device_id')
    .order('device_id')

  if (error) {
    console.error('❌ getUniqueDeviceIds error:', error)
    return []
  }

  // Get unique device IDs
  const uniqueIds = [...new Set(data.map(item => item.device_id))]
  return uniqueIds
}

/**
 * Get unique locations from sensors
 */
export async function getUniqueLocations(): Promise<string[]> {
  const { data, error } = await supabase
    .from('sensor_management')
    .select('location')
    .not('location', 'is', null)
    .order('location')

  if (error) {
    console.error('❌ getUniqueLocations error:', error)
    return []
  }

  // Get unique locations, filter out nulls
  const uniqueLocations = [...new Set(data.map(item => item.location).filter(Boolean) as string[])]
  return uniqueLocations
}

/**
 * Get unique sensor types
 */
export async function getUniqueSensorTypes(): Promise<string[]> {
  const { data, error } = await supabase
    .from('sensor_management')
    .select('sensor_type')
    .order('sensor_type')

  if (error) {
    console.error('❌ getUniqueSensorTypes error:', error)
    return []
  }

  // Get unique sensor types
  const uniqueTypes = [...new Set(data.map(item => item.sensor_type))]
  return uniqueTypes
}

// =====================================================
// ACTIVITY LOG
// =====================================================

export interface ActivityLogEntry {
  id: number
  device: string
  category: string
  action: string
  detail: Record<string, unknown> | null
  owner_id: string | null
  owner_name: string | null
  source: 'user' | 'device' | 'system'
  created_at: string
}

export async function logActivity({
  device,
  category,
  action,
  detail,
  source = 'user',
}: {
  device: string | null | undefined
  category: 'relay' | 'dosing' | 'schedule' | 'config' | 'alarm' | 'system' | 'plug' | 'maintenance'
  action: string
  detail?: Record<string, unknown>
  source?: 'user' | 'device' | 'system'
}): Promise<void> {
  if (!device) return
  // Deduplicate rapid identical log calls (e.g. button held, multi-tab race).
  // Alarm category is exempt — it has its own 5-min DB-level dedup below.
  if (category !== 'alarm' && !throttleMs(`log_${device}_${category}_${action}`, 1000)) return
  try {
    const { data: { user } } = await supabase.auth.getUser()
    let ownerName: string | null = null
    if (user && source === 'user') {
      const { data: profile } = await supabase
        .from('user_profiles')
        .select('name')
        .eq('user_id', user.id)
        .maybeSingle()
      ownerName = (profile as any)?.name ?? user.email?.split('@')[0] ?? null
    }
    // For alarm events, skip insert if an identical entry already exists within 5 minutes.
    // This is the server-side backstop against multi-tab race conditions in claimAlarmLog.
    if (category === 'alarm') {
      const fiveMinutesAgo = new Date(Date.now() - 5 * 60_000).toISOString()
      const { data: existing } = await supabase
        .from('activity_log')
        .select('id')
        .eq('device', device)
        .eq('action', action)
        .gte('created_at', fiveMinutesAgo)
        .limit(1)
        .maybeSingle()
      if (existing) return
    }

    await supabase.from('activity_log').insert({
      device,
      category,
      action,
      detail: detail ?? null,
      owner_id: source === 'user' ? (user?.id ?? null) : null,
      owner_name: ownerName,
      source,
      created_at: new Date().toISOString(),
    })
  } catch {
    // Never throw — activity logging must not break the UI
  }
}

export async function fetchActivityLog({
  device,
  category,
  ownerFilter,
  search,
  from,
  to,
  page = 1,
  pageSize = 20,
}: {
  device: string
  category?: string
  ownerFilter?: string
  search?: string
  from?: string
  to?: string
  page?: number
  pageSize?: number
}): Promise<{ data: ActivityLogEntry[]; count: number }> {
  let query = supabase
    .from('activity_log')
    .select('*', { count: 'exact' })
    .eq('device', device)
    // Firmware logs these on every rejected EC probe read (throttled to 1/min, but
    // can still fire for hours during a glitching/uncalibrated probe) — too noisy
    // to surface in the log; the "EC sensor glitching" alarm already covers it.
    .not('action', 'ilike', '%implausible%')
    .order('created_at', { ascending: false })
    .range((page - 1) * pageSize, page * pageSize - 1)

  if (category && category !== 'all') query = query.eq('category', category)
  if (ownerFilter && ownerFilter !== 'all') {
    if (ownerFilter === '__device__') {
      query = query.is('owner_id', null)
    } else {
      query = query.eq('owner_id', ownerFilter)
    }
  }
  if (search && search.trim()) query = query.ilike('action', `%${search.trim()}%`)
  if (from) query = query.gte('created_at', from)
  if (to) query = query.lte('created_at', to)

  const { data, error, count } = await query
  if (error) {
    console.error('❌ fetchActivityLog error:', error)
    return { data: [], count: 0 }
  }
  return { data: (data ?? []) as ActivityLogEntry[], count: count ?? 0 }
}

export interface ActivityOwner {
  id: string
  name: string
}

export async function fetchActivityOwners(device: string): Promise<ActivityOwner[]> {
  // owner_name is a snapshot taken at log time (profile name, or email prefix if the
  // profile had no name yet) — the same person can have several different owner_name
  // strings over time. Dedupe by the stable owner_id instead, and prefer their current
  // profile name over the historical snapshot.
  const { data, error } = await supabase
    .from('activity_log')
    .select('owner_id, owner_name')
    .eq('device', device)
    .not('owner_id', 'is', null)
    .order('created_at', { ascending: false })
  if (error) return []

  const latestNameById = new Map<string, string>()
  for (const row of data ?? []) {
    if (row.owner_name && !latestNameById.has(row.owner_id)) {
      latestNameById.set(row.owner_id, row.owner_name)
    }
  }

  const ownerIds = [...latestNameById.keys()]
  if (ownerIds.length === 0) return []

  const { data: profiles } = await supabase
    .from('user_profiles')
    .select('user_id, name')
    .in('user_id', ownerIds)
  const currentNameById = new Map((profiles ?? []).map((p: any) => [p.user_id, p.name]))

  return ownerIds
    .map(id => ({ id, name: currentNameById.get(id) ?? latestNameById.get(id)! }))
    .sort((a, b) => a.name.localeCompare(b.name))
}

// ─── WARRANTY ────────────────────────────────────────────────────────────────

export interface DeviceWarranty {
  id: string
  device: string
  start_date: string
  end_date: string
  created_at: string
  updated_at: string
}

export async function getDeviceWarranty(device: string): Promise<DeviceWarranty | null> {
  const { data, error } = await supabase
    .from('device_warranty')
    .select('*')
    .eq('device', device)
    .maybeSingle()
  if (error) { console.error('❌ getDeviceWarranty:', error); return null }
  return data as DeviceWarranty | null
}

export async function saveDeviceWarranty(
  device: string,
  start_date: string,
  end_date: string
): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase
    .from('device_warranty')
    .upsert({ device, start_date, end_date, updated_at: new Date().toISOString() }, { onConflict: 'device' })
  if (error) { console.error('❌ saveDeviceWarranty:', error); return { success: false, error: error.message } }
  return { success: true }
}

export async function extendDeviceWarranty(
  device: string,
  months: number
): Promise<{ success: boolean; error?: string }> {
  const warranty = await getDeviceWarranty(device)
  if (!warranty) return { success: false, error: 'No warranty found' }
  const newEnd = new Date(warranty.end_date)
  newEnd.setMonth(newEnd.getMonth() + months)
  return saveDeviceWarranty(device, warranty.start_date, newEnd.toISOString().split('T')[0])
}

// ─── CALIBRATION ─────────────────────────────────────────────────────────────

export interface CalibrationSchedule {
  id: string
  device: string
  sensor_id: string
  sensor_label: string
  maintenance_type: 'clean' | 'calibrate' | null
  interval_weeks: number
  next_due_date: string
  last_done_date: string | null
  last_done_by: string | null
  created_at: string
  updated_at: string
}

export interface CalibrationHistory {
  id: string
  device: string
  sensor_id: string
  sensor_label: string
  due_date: string
  done_date: string
  done_by: string
  done_by_user_id: string | null
  status: 'on_time' | 'late'
  created_at: string
}

export async function getCalibrationSchedules(device: string): Promise<CalibrationSchedule[]> {
  const { data, error } = await supabase
    .from('calibration_schedule')
    .select('*')
    .eq('device', device)
    .order('sensor_label')
  if (error) { console.error('❌ getCalibrationSchedules:', error); return [] }
  return (data ?? []) as CalibrationSchedule[]
}

export async function upsertCalibrationSchedule(
  schedule: Omit<CalibrationSchedule, 'id' | 'created_at' | 'updated_at' | 'last_done_date' | 'last_done_by'>
): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase
    .from('calibration_schedule')
    .upsert({ ...schedule, updated_at: new Date().toISOString() }, { onConflict: 'device,sensor_id,maintenance_type' })
  if (error) { console.error('❌ upsertCalibrationSchedule:', error); return { success: false, error: error.message } }
  return { success: true }
}

export async function updateCalibrationInterval(
  id: string,
  interval_weeks: number,
  maintenance_type: 'clean' | 'calibrate'
): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase
    .from('calibration_schedule')
    .update({ interval_weeks, maintenance_type, updated_at: new Date().toISOString() })
    .eq('id', id)
  if (error) { console.error('❌ updateCalibrationInterval:', error); return { success: false, error: error.message } }
  return { success: true }
}

export async function markCalibrationDone(
  schedule: CalibrationSchedule,
  doneByName: string,
  doneByUserId: string
): Promise<{ success: boolean; error?: string }> {
  const today = new Date().toISOString().split('T')[0]
  const dueDate = new Date(schedule.next_due_date)
  const doneDate = new Date(today)
  const status: 'on_time' | 'late' = doneDate <= dueDate ? 'on_time' : 'late'

  const nextDue = new Date(today)
  nextDue.setDate(nextDue.getDate() + schedule.interval_weeks * 7)
  const next_due_date = nextDue.toISOString().split('T')[0]

  const { error: schedErr } = await supabase
    .from('calibration_schedule')
    .update({
      last_done_date: today,
      last_done_by: doneByName,
      next_due_date,
      updated_at: new Date().toISOString(),
    })
    .eq('id', schedule.id)
  if (schedErr) { console.error('❌ markCalibrationDone schedule:', schedErr); return { success: false, error: schedErr.message } }

  const { error: histErr } = await supabase
    .from('calibration_history')
    .insert({
      device: schedule.device,
      sensor_id: schedule.sensor_id,
      sensor_label: schedule.sensor_label,
      due_date: schedule.next_due_date,
      done_date: today,
      done_by: doneByName,
      done_by_user_id: doneByUserId,
      status,
    })
  if (histErr) { console.error('❌ markCalibrationDone history:', histErr); return { success: false, error: histErr.message } }

  return { success: true }
}

export async function getCalibrationHistory(device: string, limit = 20): Promise<CalibrationHistory[]> {
  const { data, error } = await supabase
    .from('calibration_history')
    .select('*')
    .eq('device', device)
    .order('done_date', { ascending: false })
    .limit(limit)
  if (error) { console.error('❌ getCalibrationHistory:', error); return [] }
  return (data ?? []) as CalibrationHistory[]
}

export async function deleteCalibrationSchedule(id: string): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.from('calibration_schedule').delete().eq('id', id)
  if (error) { console.error('❌ deleteCalibrationSchedule:', error); return { success: false, error: error.message } }
  return { success: true }
}

// ─── FARM LOG ─────────────────────────────────────────────────────────────────
// Per-device logbook (fertiliser, pest control, harvest, ...). Record-keeping only. Table: farm_log.

// Latest `limit` entries, optionally of one category. `total` counts every matching entry (it ignores the limit);
// `all` counts every entry on the device whatever the category.
export async function fetchFarmLog(
  device: string,
  limit = 20,
  category?: FarmLogCategory
): Promise<{ entries: FarmLogEntry[]; total: number; all: number }> {
  let query = supabase
    .from('farm_log')
    .select('id, device, logged_at, category, amount, unit, note, created_by_name, created_at', { count: 'exact' })
    .eq('device', device)
  if (category) query = query.eq('category', category)
  const { data, count, error } = await query.order('logged_at', { ascending: false }).limit(limit)
  if (error) { console.error('❌ fetchFarmLog:', error); return { entries: [], total: 0, all: 0 } }
  const entries = (data ?? []) as FarmLogEntry[]
  const total = count ?? entries.length
  let all = total
  if (category) {
    const { count: allCount } = await supabase.from('farm_log').select('id', { count: 'exact', head: true }).eq('device', device)
    all = allCount ?? total
  }
  return { entries, total, all }
}

export async function addFarmLogEntry(
  device: string,
  entry: { logged_at: string; category: FarmLogCategory; amount: number | null; unit: FarmLogUnit | null; note?: string }
): Promise<{ success: boolean; error?: string }> {
  // The author's name is stored on the row because other users' profiles are not readable
  // (same rule as logActivity: profile name, else the email prefix).
  const { data: { user } } = await supabase.auth.getUser()
  let createdByName: string | null = null
  if (user) {
    const { data: profile } = await supabase.from('user_profiles').select('name').eq('user_id', user.id).maybeSingle()
    createdByName = (profile as { name?: string | null } | null)?.name ?? user.email?.split('@')[0] ?? null
  }
  const { error } = await supabase.from('farm_log').insert({
    device,
    logged_at: entry.logged_at,
    category: entry.category,
    amount: entry.amount,
    unit: entry.amount === null ? null : entry.unit,
    note: entry.note?.trim() || null,
    created_by_name: createdByName,
  })
  if (error) { console.error('❌ addFarmLogEntry:', error); return { success: false, error: error.message } }
  return { success: true }
}

export async function deleteFarmLogEntry(id: number): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase.from('farm_log').delete().eq('id', id)
  if (error) { console.error('❌ deleteFarmLogEntry:', error); return { success: false, error: error.message } }
  return { success: true }
}

// ─── HEADER ALERT COUNTS ──────────────────────────────────────────────────────
// Backs the Maintenance / Help & Support notification badges in DashboardHeader.

export async function getOverdueMaintenanceCount(device: string): Promise<number> {
  const [scheduleResult, warranty] = await Promise.all([
    supabase
      .from('calibration_schedule')
      .select('id', { count: 'exact', head: true })
      .eq('device', device)
      .lt('next_due_date', todayDateStr()),
    getDeviceWarranty(device),
  ])
  if (scheduleResult.error) {
    console.error('❌ getOverdueMaintenanceCount schedules:', scheduleResult.error)
  }
  const warrantyExpired = warranty ? isWarrantyExpired(warranty.end_date) : false
  return (scheduleResult.count ?? 0) + (warrantyExpired ? 1 : 0)
}

export async function getOpenCaseCount(includeAssigned = false): Promise<number> {
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return 0
  let query = supabase
    .from('cases')
    .select('id', { count: 'exact', head: true })
    // 'resolved' counts too — that's the status where the creator has an
    // actionable Acknowledge & Close panel waiting, not something already done.
    .in('status', ['open', 'in_progress', 'resolved'])
  query = includeAssigned
    ? query.or(`created_by.eq.${user.id},assigned_to.eq.${user.id}`)
    : query.eq('created_by', user.id)
  const { count, error } = await query
  if (error) { console.error('❌ getOpenCaseCount:', error); return 0 }
  return count ?? 0
}

// ── Rain ──────────────────────────────────────────────────────────────────────

export async function fetchRainDailyTotals(
  deviceName: string,
): Promise<{ success: boolean; data?: { date: string; total_mm: number }[]; error?: string }> {
  // Daily MAX is computed server-side (get_rain_daily_totals RPC). This avoids the
  // PostgREST 1000-row cap that previously dropped recent days: the rain sensor
  // uploads ~287 rows/day, so a 7-day raw fetch (~2000 rows) was truncated to the
  // oldest 1000 and the latest days silently fell off the chart.
  // Window is 8 days to safely cover the 7 MYT calendar days the caller renders.
  const { data, error } = await supabase.rpc('get_rain_daily_totals', {
    p_device: deviceName,
    p_days: 8,
  })

  if (error) return { success: false, error: error.message }

  // Map RPC rows (date_myt → total_mm) for lookup
  const dayMap = new Map<string, number>()
  ;(data ?? []).forEach((row: { date_myt: string; total_mm: number | string }) => {
    const val = typeof row.total_mm === 'number' ? row.total_mm : parseFloat(row.total_mm as string)
    if (!isNaN(val)) dayMap.set(row.date_myt, val)
  })

  // Build 7-day array (oldest → today) in UTC+8
  const result: { date: string; total_mm: number }[] = []
  for (let i = 6; i >= 0; i--) {
    const localMs = Date.now() + 8 * 3600 * 1000 - i * 86400 * 1000
    const d = new Date(localMs)
    const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
    result.push({ date: dateStr, total_mm: dayMap.get(dateStr) ?? 0 })
  }

  return { success: true, data: result }
}

export interface NoiseDayRange {
  date: string
  min_db: number
  max_db: number
  avg_db: number
}

export async function fetchNoiseDailyRange(
  deviceName: string,
  sensorId: string = 'no_35',
): Promise<{ success: boolean; data?: NoiseDayRange[]; error?: string }> {
  const { data, error } = await supabase.rpc('get_noise_daily_range', {
    p_device: deviceName,
    p_days: 8,
    p_sensor_id: sensorId,
  })

  if (error) return { success: false, error: error.message }

  const dayMap = new Map<string, { min_db: number; max_db: number; avg_db: number }>()
  ;(data ?? []).forEach((row: { date_myt: string; min_db: number | string; max_db: number | string; avg_db: number | string }) => {
    const min = typeof row.min_db === 'number' ? row.min_db : parseFloat(row.min_db as string)
    const max = typeof row.max_db === 'number' ? row.max_db : parseFloat(row.max_db as string)
    const avg = typeof row.avg_db === 'number' ? row.avg_db : parseFloat(row.avg_db as string)
    if (!isNaN(min) && !isNaN(max) && !isNaN(avg)) dayMap.set(row.date_myt, { min_db: min, max_db: max, avg_db: avg })
  })

  const result: NoiseDayRange[] = []
  for (let i = 6; i >= 0; i--) {
    const localMs = Date.now() + 8 * 3600 * 1000 - i * 86400 * 1000
    const d = new Date(localMs)
    const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`
    const found = dayMap.get(dateStr)
    result.push({ date: dateStr, min_db: found?.min_db ?? 0, max_db: found?.max_db ?? 0, avg_db: found?.avg_db ?? 0 })
  }

  return { success: true, data: result }
}

export interface WindRoseSample {
  speed: number   // m/s
  dir: number     // degrees, 0=N clockwise
}

export async function fetchWindRoseData(
  deviceName: string,
  windSpeedSensorId: string,
  windDirSensorId: string,
  hours: number = 24
): Promise<{ success: boolean; data?: WindRoseSample[]; error?: string }> {
  try {
    const cutoff = new Date()
    cutoff.setHours(cutoff.getHours() - hours)

    const { data, error } = await supabase
      .from('sensor_metrics')
      .select('sensor_id, value, updated_at')
      .eq('device', deviceName)
      .in('sensor_id', [windSpeedSensorId, windDirSensorId])
      .gte('updated_at', cutoff.toISOString())
      .order('updated_at', { ascending: true })

    if (error) return { success: false, error: error.message }

    const merged = mergePairedRows(data ?? [], windSpeedSensorId, windDirSensorId)
    const samples: WindRoseSample[] = merged
      .filter((p): p is { timestamp: number; a: number; b: number } => p.a !== null && p.b !== null)
      .map(p => ({ speed: p.a, dir: p.b }))

    return { success: true, data: samples }
  } catch (err: any) {
    return { success: false, error: err?.message || String(err) }
  }
}

// ── Sensor presence ─────────────────────────────────────────────────────────
// Reads device_management.sensor (the provisioned-at-boot JSON, source of truth)
// and reports which optional sensors a device physically has. Used to decide
// whether to render the Ambient / Rain cards on the dashboard.

export interface SensorEntry {
  id: string    // e.g. 'ec_03', 'wl_13'
  name: string  // from sensor_config.sensor_name; empty string when not set
}

export interface SensorPresence {
  ec:      SensorEntry[]
  wl:      SensorEntry[]
  ambient: SensorEntry[]
  rain:    SensorEntry[]
  weather: SensorEntry[]
}

export async function getDeviceSensorPresence(deviceName: string): Promise<SensorPresence> {
  const absent: SensorPresence = { ec: [], wl: [], ambient: [], rain: [], weather: [] }

  // 1. Get device sensor JSON + MAC for sensor_management lookup
  const { data: devData, error: devError } = await supabase
    .from('device_management')
    .select('sensor, mac')
    .eq('device', deviceName)
    .maybeSingle()

  if (devError || !devData?.sensor) return absent

  // 2. Parse sensor JSON from device_management.sensor
  let sensorObj: unknown = devData.sensor
  if (typeof sensorObj === 'string') {
    try { sensorObj = JSON.parse(sensorObj) } catch { return absent }
  }
  if (!sensorObj || typeof sensorObj !== 'object') return absent

  const entries = Array.isArray(sensorObj) ? sensorObj : Object.values(sensorObj)

  // 3. Build detected sensor list with sensor_ids
  const detected: Array<{ sensor_id: string; type: string }> = []
  for (const entry of entries) {
    const e = entry as { type?: unknown; ID?: unknown; id?: unknown }
    const rawType = String(e.type ?? '').toLowerCase()
    const rawId   = String(e.ID ?? (typeof e.id === 'string' || typeof e.id === 'number' ? e.id : '') ?? '')
    if (!rawId || !rawType) continue

    const padded = rawId.padStart(2, '0')
    if (rawType.includes('ec'))                                    detected.push({ sensor_id: `ec_${padded}`,   type: 'ec'      })
    else if (rawType.includes('wl') || rawType.includes('water')) detected.push({ sensor_id: `wl_${padded}`,   type: 'wl'      })
    else if (rawType.includes('amb'))                             detected.push({ sensor_id: `amb_${padded}`,  type: 'ambient' })
    else if (rawType.includes('rain'))                            detected.push({ sensor_id: `rain_${padded}`, type: 'rain'    })
    else if (rawType.includes('met'))                             detected.push({ sensor_id: `met_${padded}`,  type: 'weather' })
  }

  if (detected.length === 0) return absent

  // 4. Fetch sensor names from sensor_config (keyed by device name + sensor_id)
  const nameMap: Record<string, string> = {}
  const { data: scData } = await supabase
    .from('sensor_config')
    .select('sensor_id, sensor_name')
    .eq('device', deviceName)
    .eq('is_active', true)

  if (scData) {
    for (const sc of scData) {
      if (sc.sensor_name) nameMap[sc.sensor_id] = sc.sensor_name
    }
  }

  // 5. Assemble presence object
  const presence: SensorPresence = { ec: [], wl: [], ambient: [], rain: [], weather: [] }
  for (const d of detected) {
    const entry: SensorEntry = { id: d.sensor_id, name: nameMap[d.sensor_id] || '' }
    const key = d.type as keyof SensorPresence
    if (key in presence) presence[key].push(entry)
  }
  return presence
}

// Creates a sensor_config stub (thresholds left null - a human still sets those)
// for any sensor present in a SensorPresence result that doesn't have a config
// row yet, and refreshes last_detected_at for every sensor still present so the
// Admin panel can tell a genuinely stale entry (last_detected_at never updated
// by a sync) from one that's just waiting on thresholds. Called after a rescan
// completes, so newly-detected sensors show up without a separate manual add.
// Idempotent: upserting with only these columns set doesn't touch existing
// thresholds/name on rows that already exist.
//
// Also auto-links non-EC/WL sensors (LoRa, by the fixed-hardware rule every
// device follows) to the device's LoRa node when there's exactly one active
// node - with only one possible node, there's no ambiguity. Zero or multiple
// nodes leaves lora_node_id untouched: nothing to link to, or genuinely
// ambiguous which physical node relayed it, so that stays a manual pick.
export async function syncSensorConfigFromPresence(deviceName: string, presence: SensorPresence): Promise<void> {
  const ids = [...presence.ec, ...presence.wl, ...presence.ambient, ...presence.rain, ...presence.weather].map((e) => e.id)
  // getDeviceSensorPresence() returns this same empty result for a real DB
  // error, a never-registered device, AND a null device_management.sensor
  // column - it can't tell "genuinely zero sensors" apart from "no reliable
  // data". Firmware's own uploadSensorConfig() never even attempts to report
  // zero (it early-returns and leaves the column at its last real value), so
  // an empty presence here is never a trustworthy "nothing is detected"
  // signal. Do nothing rather than risk wiping every sensor's detected state
  // for this device on a transient read or an offline/unregistered device.
  if (ids.length === 0) return

  const { data: loraNodes } = await supabase
    .from('lora_nodes')
    .select('id')
    .eq('device', deviceName)
    .eq('is_active', true)
  const soleLoraNodeId = loraNodes && loraNodes.length === 1 ? loraNodes[0].id : null

  const now = new Date().toISOString()
  const rows = ids.map((sensor_id) => {
    const isLoraType = !sensor_id.startsWith('ec_') && !sensor_id.startsWith('wl_')
    const row: { device: string; sensor_id: string; last_detected_at: string; lora_node_id?: string } =
      { device: deviceName, sensor_id, last_detected_at: now }
    if (isLoraType && soleLoraNodeId) row.lora_node_id = soleLoraNodeId
    return row
  })
  await supabase.from('sensor_config').upsert(rows, { onConflict: 'device,sensor_id' })

  // Symmetric half: any other ec/wl/amb/rain/met sensor configured for this
  // device that THIS scan did not report is no longer present, so clear its
  // last_detected_at rather than leaving a one-time-ever detection looking
  // permanently "detected". Scoped to only the five prefixes
  // getDeviceSensorPresence() can actually confirm or deny - relay (r_xx) and
  // pH (ph_xx) are valid manual "Add sensor" types but are structurally
  // invisible to the firmware presence scan, so they must never be touched
  // here or they'd get silently cleared (and hidden) the moment they're
  // added. Existing rows are fetched and filtered/targeted by an explicit
  // array (.in()) rather than hand-building a PostgREST filter string out of
  // device-reported sensor IDs. Only clears the timestamp - the row, its
  // thresholds/name, and is_active (owned by the sync_direct_sensors/
  // sync_lora_sensors DB triggers) are untouched.
  const DETECTABLE_PREFIXES = ['ec_', 'wl_', 'amb_', 'rain_', 'met_']
  const { data: existingRows } = await supabase
    .from('sensor_config')
    .select('sensor_id, last_detected_at')
    .eq('device', deviceName)
  const staleIds = (existingRows ?? [])
    .filter((r) => r.last_detected_at !== null)
    .filter((r) => DETECTABLE_PREFIXES.some((p) => r.sensor_id.startsWith(p)))
    .filter((r) => !ids.includes(r.sensor_id))
    .map((r) => r.sensor_id)
  if (staleIds.length > 0) {
    await supabase.from('sensor_config').update({ last_detected_at: null }).eq('device', deviceName).in('sensor_id', staleIds)
  }
}

// ─── Dashboard layout per-device ───────────────────────────────────────────

export interface LayoutEntry {
  id: string       // instanceId: 'ec_03', 'wl_13', 'relay_control', 'alarms', etc.
  visible: boolean
}

export interface DashboardLayoutConfig {
  entries: LayoutEntry[]
  columns: 2 | 3   // grid columns from the lg breakpoint (1024px) up; always 1 below that
}

// dashboard_layout used to store a bare LayoutEntry[]. Older rows still have that
// shape, so a plain array is read as columns: 2 (today's fixed behaviour) rather
// than losing the saved order/visibility.
export async function getDashboardLayout(deviceName: string): Promise<DashboardLayoutConfig | null> {
  const { data, error } = await supabase
    .from('device_management')
    .select('dashboard_layout')
    .eq('device', deviceName)
    .maybeSingle()

  if (error || !data || !data.dashboard_layout) return null
  const raw = data.dashboard_layout as unknown

  if (Array.isArray(raw)) return { entries: raw as LayoutEntry[], columns: 2 }
  const obj = raw as { entries?: unknown; columns?: unknown }
  if (!Array.isArray(obj.entries)) return null
  return { entries: obj.entries as LayoutEntry[], columns: obj.columns === 3 ? 3 : 2 }
}

export async function saveDashboardLayout(
  deviceName: string,
  config: DashboardLayoutConfig
): Promise<{ success: boolean; error?: string }> {
  const { error } = await supabase
    .from('device_management')
    .update({ dashboard_layout: config, updated_at: new Date().toISOString() })
    .eq('device', deviceName)

  if (error) return { success: false, error: error.message }
  return { success: true }
}

// ── Dry Spell Analysis ───────────────────────────────────────────────────────
// Returns the current consecutive dry-day streak (days with < 1mm rainfall)
// ending today, plus the date and amount of the last rain event.
//
// Two-pass: primary window is 30 days. If all 30 are dry, a second lightweight
// query finds the last-ever non-zero reading so the streak is never capped.

export interface DrySpellResult {
  dryDays: number;         // 0 = rained today
  lastRainDate: string | null;   // "YYYY-MM-DD" UTC+8
  lastRainMm: number | null;
}

export async function fetchDrySpell(
  deviceName: string,
): Promise<{ success: boolean } & DrySpellResult & { error?: string }> {
  const WINDOW = 30;
  const utc8NowMs = Date.now() + 8 * 3600 * 1000;

  // Daily MAX via RPC (see fetchRainDailyTotals) — avoids the PostgREST 1000-row
  // cap that previously truncated a 30-day raw fetch to the oldest ~3 days, making
  // every recent day read as dry. Window is WINDOW+1 days to cover the calendar
  // span the loop below iterates over.
  const cutoff = new Date(utc8NowMs - (WINDOW - 1) * 86400 * 1000);
  cutoff.setUTCHours(0, 0, 0, 0);

  const { data, error } = await supabase.rpc('get_rain_daily_totals', {
    p_device: deviceName,
    p_days: WINDOW + 1,
  });

  if (error) return { success: false, dryDays: 0, lastRainDate: null, lastRainMm: null, error: error.message };

  // Map RPC rows (date_myt → MAX value)
  const dayMap = new Map<string, number>();
  (data ?? []).forEach((row: { date_myt: string; total_mm: number | string }) => {
    const val = typeof row.total_mm === 'number' ? row.total_mm : parseFloat(row.total_mm as string);
    if (!isNaN(val)) dayMap.set(row.date_myt, val);
  });

  // Today string in UTC+8
  const todayD = new Date(utc8NowMs);
  const todayStr = `${todayD.getUTCFullYear()}-${String(todayD.getUTCMonth() + 1).padStart(2, '0')}-${String(todayD.getUTCDate()).padStart(2, '0')}`;

  let dryDays = 0;
  let lastRainDate: string | null = null;
  let lastRainMm: number | null = null;
  let allDry = true;

  for (let i = 0; i < WINDOW; i++) {
    const d = new Date(utc8NowMs - i * 86400 * 1000);
    const dateStr = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    const mm = dayMap.get(dateStr) ?? 0;

    if (mm >= 1) {
      lastRainDate = dateStr;
      lastRainMm = mm;
      allDry = false;
      break;
    }
    dryDays++;
  }

  // All 30 days dry — find the last-ever rain reading before the window
  if (allDry) {
    const { data: prevData } = await supabase
      .from('sensor_metrics')
      .select('value, updated_at')
      .eq('device', deviceName)
      .eq('sensor_id', 'rain_30')
      .lt('updated_at', cutoff.toISOString())
      .gt('value', 0)
      .order('updated_at', { ascending: false })
      .limit(1);

    if (prevData && prevData.length > 0) {
      const localMs = new Date(prevData[0].updated_at).getTime() + 8 * 3600 * 1000;
      const d = new Date(localMs);
      lastRainDate = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      const val = typeof prevData[0].value === 'number' ? prevData[0].value : parseFloat(prevData[0].value as string);
      lastRainMm = isNaN(val) ? null : val;

      // Exact streak: days from last rain date to today
      const lastRainDayMs = new Date(lastRainDate + 'T00:00:00Z').getTime();
      const todayDayMs = new Date(todayStr + 'T00:00:00Z').getTime();
      dryDays = Math.round((todayDayMs - lastRainDayMs) / 86400000);
    }
    // If still no prior rain found: dryDays stays at WINDOW, lastRainDate stays null
  }

  return { success: true, dryDays, lastRainDate, lastRainMm };
}
