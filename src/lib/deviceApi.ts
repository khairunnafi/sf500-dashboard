// Device Management API Functions

import { supabase } from './supabase';
import type { Device, DeviceSensor, DeviceFormData, SensorFormData } from '@/types/device';
import mqtt from 'mqtt';

// ========================================
// DEVICE CRUD OPERATIONS
// ========================================

export async function getAllDevices(): Promise<Device[]> {
  const { data, error } = await supabase
    .from('device_management')
    .select('*')
    .order('created_at', { ascending: false });

  if (error) {
    console.error('Error fetching devices:', error);
    return [];
  }

  // Fetch sensor counts separately for each device
  const devicesWithCounts = await Promise.all(
    (data || []).map(async (device) => {
      const { count } = await supabase
        .from('sensor_management')
        .select('*', { count: 'exact', head: true })
        .eq('device_id', device.device_mac);
      
      return {
        ...device,
        sensors: [{ count: count || 0 }]
      };
    })
  );

  return devicesWithCounts;
}

export async function getDeviceById(deviceId: string): Promise<Device | null> {
  const { data, error } = await supabase
    .from('device_management')
    .select('*')
    .eq('device_mac', deviceId)
    .single();

  if (error) {
    console.error('Error fetching device:', error);
    return null;
  }

  return data;
}

export async function getDeviceWithSensors(deviceId: string) {
  const [device, sensors] = await Promise.all([
    getDeviceById(deviceId),
    getDeviceSensors(deviceId)
  ]);

  return { device, sensors };
}

export async function createDevice(formData: DeviceFormData) {
  // Keep MAC address with colons for consistency with sensor_management
  const formattedMac = formatMacAddress(formData.device_id);

  const deviceData = {
    device_mac: formattedMac,
    device_name: formData.device_name,
    device_type: 'ESP32 AM100',
    location: formData.location || 'Pending Configuration',
    status: formData.status || 'pending',
    firmware_version: 'v2.0 (Dynamic Config)',
    installation_date: new Date().toISOString(),
    last_seen: new Date().toISOString()
  };

  const { data, error } = await supabase
    .from('device_management')
    .insert([deviceData])
    .select()
    .single();

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data };
}

export async function updateDevice(deviceId: string, formData: Partial<DeviceFormData>) {
  const updateData: any = {};

  if (formData.device_name) updateData.device_name = formData.device_name;
  if (formData.location) updateData.location = formData.location;
  if (formData.status) updateData.status = formData.status;

  updateData.updated_at = new Date().toISOString();

  const { data, error } = await supabase
    .from('device_management')
    .update(updateData)
    .eq('device_mac', deviceId)
    .select()
    .single();

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data };
}

export async function deleteDevice(deviceId: string) {
  // First delete all sensors for this device
  await supabase
    .from('sensor_management')
    .delete()
    .eq('device_id', deviceId);

  const { error } = await supabase
    .from('device_management')
    .delete()
    .eq('device_mac', deviceId);

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true };
}

// ========================================
// SENSOR CRUD OPERATIONS
// ========================================

export async function getDeviceSensors(deviceMac: string): Promise<DeviceSensor[]> {
  const { data, error } = await supabase
    .from('sensor_management')
    .select('*')
    .eq('device_id', deviceMac)
    .order('modbus_id', { ascending: true });

  if (error) {
    console.error('Error fetching sensors:', error);
    return [];
  }

  return data || [];
}

export async function createSensor(deviceMac: string, formData: SensorFormData) {
  // Check for duplicate Modbus ID on same device
  const existing = await supabase
    .from('sensor_management')
    .select('modbus_id')
    .eq('device_id', deviceMac)
    .eq('modbus_id', formData.modbus_id);

  if (existing.data && existing.data.length > 0) {
    return {
      success: false,
      error: `Modbus ID ${formData.modbus_id} is already in use on this device`
    };
  }

  const sensorData = {
    device_id: deviceMac,
    sensor_name: formData.sensor_name,
    sensor_type: formData.sensor_type,
    modbus_id: formData.modbus_id,
    modbus_function: formData.modbus_function,
    register_start: formData.register_start,
    register_count: formData.register_count,
    location: formData.location,
    enabled: formData.enabled,
    config_json: formData.config_json,
    created_at: new Date().toISOString()
  };

  const { data, error } = await supabase
    .from('sensor_management')
    .insert([sensorData])
    .select()
    .single();

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data };
}

export async function updateSensor(sensorId: string, formData: Partial<SensorFormData>) {
  const updateData: any = { ...formData };
  updateData.updated_at = new Date().toISOString();

  const { data, error } = await supabase
    .from('sensor_management')
    .update(updateData)
    .eq('id', sensorId)
    .select()
    .single();

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true, data };
}

export async function deleteSensor(sensorId: string) {
  const { error } = await supabase
    .from('sensor_management')
    .delete()
    .eq('id', sensorId);

  if (error) {
    return { success: false, error: error.message };
  }

  return { success: true };
}

// ========================================
// CONFIGURATION MANAGEMENT
// ========================================

export async function getDeviceConfig(deviceId: string) {
  const { device, sensors } = await getDeviceWithSensors(deviceId);

  if (!device) {
    return null;
  }

  return {
    device_id: device.device_mac,
    device_name: device.device_name,
    sensors: sensors.map(s => ({
      id: s.id,
      sensor_name: s.sensor_name,
      sensor_type: s.sensor_type,
      modbus_id: s.modbus_id,
      modbus_function: s.modbus_function,
      register_start: s.register_start,
      register_count: s.register_count,
      location: s.location,
      enabled: s.enabled
    }))
  };
}

export async function pushConfigToDevice(deviceId: string): Promise<{ success: boolean; error?: string }> {
  try {
    const config = await getDeviceConfig(deviceId);

    if (!config) {
      return { success: false, error: 'Device not found' };
    }

    const device = await getDeviceById(deviceId);
    if (!device) {
      return { success: false, error: 'Device not found' };
    }

    const mqttTopic = `dtu/${deviceId}/config`;
    // Use secure WebSocket (wss://) in production (Railway, HTTPS), plain ws in development
    const MQTT_BROKER = import.meta.env.PROD
      ? 'wss://broker.emqx.io:8084/mqtt'
      : 'ws://broker.emqx.io:8083/mqtt';

    return new Promise((resolve) => {
      const client = mqtt.connect(MQTT_BROKER, {
        clientId: `config_push_${Math.random().toString(16).slice(2, 10)}`,
        clean: true,
        reconnectPeriod: 0
      });

      client.on('connect', () => {
        client.publish(mqttTopic, JSON.stringify(config), { qos: 1 }, (err) => {
          if (err) {
            resolve({ success: false, error: err.message });
          } else {
            resolve({ success: true });
          }
          client.end();
        });
      });

      client.on('error', (err) => {
        resolve({ success: false, error: err.message });
        client.end();
      });

      // Timeout after 10 seconds
      setTimeout(() => {
        resolve({ success: false, error: 'Connection timeout' });
        client.end();
      }, 10000);
    });
  } catch (error: any) {
    return { success: false, error: error.message };
  }
}

// ========================================
// UTILITY FUNCTIONS
// ========================================

export async function getUniqueLocations(): Promise<string[]> {
  const { data } = await supabase
    .from('device_management')
    .select('location')
    .not('location', 'is', null);

  if (!data) return [];

  const locations = [...new Set(data.map(d => d.location).filter(Boolean))];
  return locations as string[];
}

export async function getDeviceStatusCounts() {
  const devices = await getAllDevices();

  return {
    total: devices.length,
    online: devices.filter(d => d.status === 'online').length,
    offline: devices.filter(d => d.status === 'offline').length,
    pending: devices.filter(d => d.status === 'pending').length,
    maintenance: devices.filter(d => d.status === 'maintenance').length
  };
}

export function formatMacAddress(mac: string): string {
  // Convert 34EAE7F0701C → 34:EA:E7:F0:70:1C
  return mac.match(/.{1,2}/g)?.join(':').toUpperCase() || mac;
}

export function unformatMacAddress(mac: string): string {
  // Convert 34:EA:E7:F0:70:1C → 34EAE7F0701C
  return mac.replace(/:/g, '').toUpperCase();
}
