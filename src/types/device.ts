// Device and Sensor Type Definitions

export interface Device {
  id?: string;              // UUID (from device_management table)
  device_mac: string;       // MAC address with colons (e.g., "08:92:72:9A:D3:EC")
  device_name: string;      // User-friendly name
  device_type?: string;     // Device type (e.g., "ESP32 SF500")
  location?: string;        // Physical location
  status: 'online' | 'offline' | 'pending' | 'maintenance';
  firmware_version?: string;
  installation_date?: string; // ISO timestamp
  last_seen?: string;       // ISO timestamp
  created_at?: string;
  updated_at?: string;
  created_by?: string;      // User ID who created
  remarks?: string;         // Additional notes
  sensors?: { count: number }[]; // Sensor count from JOIN query
}

export interface DeviceSensor {
  id: string;               // UUID
  device_id: string;        // FK to device
  sensor_name: string;      // "EC Sensor - Main Tank"
  sensor_type: SensorType;
  modbus_id: number;        // 1-247
  modbus_function: 2 | 3 | 4;
  register_start: number;
  register_count: number;
  location?: string;
  enabled: boolean;
  config_json?: any;        // Additional sensor-specific config
  created_at: string;
  updated_at?: string;
}

export type SensorType = 
  | 'EC Sensor'
  | 'Water Level'
  | 'pH Sensor'
  | 'Temperature'
  | 'DO Sensor'
  | 'ORP Sensor'
  | 'Custom';

export interface SensorTemplate {
  type: SensorType;
  defaultFunction: 2 | 3 | 4;
  defaultRegisterStart: number;
  defaultRegisterCount: number;
  icon: string;
  description: string;
}

export const SENSOR_TEMPLATES: Record<SensorType, SensorTemplate> = {
  'EC Sensor': {
    type: 'EC Sensor',
    defaultFunction: 3,
    defaultRegisterStart: 0,
    defaultRegisterCount: 4,
    icon: '⚡',
    description: 'Electrical Conductivity + Temperature'
  },
  'Water Level': {
    type: 'Water Level',
    defaultFunction: 3,
    defaultRegisterStart: 4,
    defaultRegisterCount: 1,
    icon: '💧',
    description: 'Water level sensor (mmH₂O)'
  },
  'pH Sensor': {
    type: 'pH Sensor',
    defaultFunction: 3,
    defaultRegisterStart: 0,
    defaultRegisterCount: 2,
    icon: '🧪',
    description: 'pH level measurement'
  },
  'Temperature': {
    type: 'Temperature',
    defaultFunction: 3,
    defaultRegisterStart: 0,
    defaultRegisterCount: 1,
    icon: '🌡️',
    description: 'Temperature sensor'
  },
  'DO Sensor': {
    type: 'DO Sensor',
    defaultFunction: 3,
    defaultRegisterStart: 0,
    defaultRegisterCount: 2,
    icon: '🫧',
    description: 'Dissolved Oxygen sensor'
  },
  'ORP Sensor': {
    type: 'ORP Sensor',
    defaultFunction: 3,
    defaultRegisterStart: 0,
    defaultRegisterCount: 1,
    icon: '⚗️',
    description: 'Oxidation-Reduction Potential'
  },
  'Custom': {
    type: 'Custom',
    defaultFunction: 3,
    defaultRegisterStart: 0,
    defaultRegisterCount: 1,
    icon: '🔧',
    description: 'Custom Modbus sensor'
  }
};

export interface DeviceFormData {
  device_id: string;        // MAC address input (for compatibility)
  device_name: string;
  location?: string;
  status: 'online' | 'offline' | 'pending' | 'maintenance';
  device_type?: string;
  firmware_version?: string;
}

export interface SensorFormData {
  sensor_name: string;
  sensor_type: SensorType;
  modbus_id: number;
  modbus_function: 2 | 3 | 4;
  register_start: number;
  register_count: number;
  location?: string;
  enabled: boolean;
  config_json?: any;
}
