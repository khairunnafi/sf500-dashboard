import React, { useState, useEffect } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from '@/components/ui/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useToast } from '@/hooks/use-toast';
import { 
  Plus, Eye, Edit, Trash2, Settings, RefreshCw, Download, Upload,
  Search, Filter, X, Wifi, WifiOff, Clock, MapPin, Activity,
  Zap, Droplet, Thermometer, Send, LayoutGrid, LayoutList
} from 'lucide-react';
import type { Device, DeviceSensor, SensorType, DeviceFormData, SensorFormData } from '@/types/device';
import { SENSOR_TEMPLATES } from '@/types/device';
import * as DeviceAPI from '@/lib/deviceApi';

const DeviceManagement: React.FC = () => {
  const [devices, setDevices] = useState<Device[]>([]);
  const [filteredDevices, setFilteredDevices] = useState<Device[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  
  // Filter states
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  
  // Filter options
  const [locations, setLocations] = useState<string[]>([]);
  
  // Modal states
  const [isAddDeviceOpen, setIsAddDeviceOpen] = useState(false);
  const [isEditDeviceOpen, setIsEditDeviceOpen] = useState(false);
  const [isViewDeviceOpen, setIsViewDeviceOpen] = useState(false);
  const [isConfigureSensorsOpen, setIsConfigureSensorsOpen] = useState(false);
  const [isAddSensorOpen, setIsAddSensorOpen] = useState(false);
  const [isEditSensorOpen, setIsEditSensorOpen] = useState(false);
  const [isDeleteDeviceOpen, setIsDeleteDeviceOpen] = useState(false);
  const [isDeleteSensorOpen, setIsDeleteSensorOpen] = useState(false);
  
  const [selectedDevice, setSelectedDevice] = useState<Device | null>(null);
  const [selectedSensor, setSelectedSensor] = useState<DeviceSensor | null>(null);
  const [deviceSensors, setDeviceSensors] = useState<DeviceSensor[]>([]);
  
  // Form states
  const [deviceForm, setDeviceForm] = useState<DeviceFormData>({
    device_id: '',
    device_name: '',
    location: '',
    status: 'pending',
    device_type: 'ESP32 SF500',
    firmware_version: 'v2.0 (Dynamic Config)'
  });
  
  const [sensorForm, setSensorForm] = useState<SensorFormData>({
    sensor_name: '',
    sensor_type: 'EC Sensor',
    modbus_id: 1,
    modbus_function: 3,
    register_start: 0,
    register_count: 1,
    location: '',
    enabled: true,
    config_json: null
  });
  
  const { toast } = useToast();

  useEffect(() => {
    loadDevices();
    loadFilterOptions();
  }, []);

  useEffect(() => {
    applyFilters();
  }, [devices, locationFilter, statusFilter, searchQuery]);

  const loadDevices = async () => {
    setLoading(true);
    const data = await DeviceAPI.getAllDevices();
    setDevices(data);
    setLoading(false);
  };

  const loadFilterOptions = async () => {
    const locs = await DeviceAPI.getUniqueLocations();
    setLocations(locs);
  };

  const loadDeviceSensors = async (deviceId: string) => {
    const sensors = await DeviceAPI.getDeviceSensors(deviceId);
    setDeviceSensors(sensors);
  };

  const applyFilters = () => {
    let filtered = [...devices];

    if (locationFilter !== 'all') {
      filtered = filtered.filter(d => d.location === locationFilter);
    }

    if (statusFilter !== 'all') {
      filtered = filtered.filter(d => d.status === statusFilter);
    }

    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(d => 
        d.device_name.toLowerCase().includes(query) ||
        d.device_mac.toLowerCase().includes(query) ||
        (d.location && d.location.toLowerCase().includes(query))
      );
    }

    setFilteredDevices(filtered);
  };

  const clearFilters = () => {
    setLocationFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
  };

  // Device CRUD handlers
  const handleAddDevice = async () => {
    if (!deviceForm.device_id.trim() || !deviceForm.device_name.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Device MAC and name are required',
        variant: 'destructive'
      });
      return;
    }

    const result = await DeviceAPI.createDevice(deviceForm);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: '✅ Device registered! Now configure sensors.',
      });
      setIsAddDeviceOpen(false);
      resetDeviceForm();
      loadDevices();
      
      // Auto-open configure sensors modal
      if (result.data) {
        setSelectedDevice(result.data);
        setIsConfigureSensorsOpen(true);
      }
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to add device',
        variant: 'destructive'
      });
    }
  };

  const handleEditDevice = async () => {
    if (!selectedDevice) return;

    const result = await DeviceAPI.updateDevice(selectedDevice.device_mac, deviceForm);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: 'Device updated successfully',
      });
      setIsEditDeviceOpen(false);
      setSelectedDevice(null);
      resetDeviceForm();
      loadDevices();
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to update device',
        variant: 'destructive'
      });
    }
  };

  const handleDeleteDevice = async () => {
    if (!selectedDevice) return;

    const result = await DeviceAPI.deleteDevice(selectedDevice.device_mac);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: 'Device deleted successfully',
      });
      setIsDeleteDeviceOpen(false);
      setSelectedDevice(null);
      loadDevices();
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to delete device',
        variant: 'destructive'
      });
    }
  };

  // Sensor CRUD handlers
  const handleAddSensor = async (pushConfig = false) => {
    if (!selectedDevice) return;

    if (!sensorForm.sensor_name.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Sensor name is required',
        variant: 'destructive'
      });
      return;
    }

    if (sensorForm.modbus_id < 1 || sensorForm.modbus_id > 247) {
      toast({
        title: 'Validation Error',
        description: 'Modbus ID must be between 1 and 247',
        variant: 'destructive'
      });
      return;
    }

    const result = await DeviceAPI.createSensor(selectedDevice.device_mac, sensorForm);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: 'Sensor added successfully',
      });
      setIsAddSensorOpen(false);
      resetSensorForm();
      loadDeviceSensors(selectedDevice.device_mac);

      if (pushConfig) {
        handlePushConfig(selectedDevice.device_mac);
      }
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to add sensor',
        variant: 'destructive'
      });
    }
  };

  const handleEditSensor = async () => {
    if (!selectedSensor) return;

    const result = await DeviceAPI.updateSensor(selectedSensor.id, sensorForm);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: 'Sensor updated successfully',
      });
      setIsEditSensorOpen(false);
      setSelectedSensor(null);
      resetSensorForm();
      if (selectedDevice) {
        loadDeviceSensors(selectedDevice.device_mac);
      }
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to update sensor',
        variant: 'destructive'
      });
    }
  };

  const handleDeleteSensor = async () => {
    if (!selectedSensor) return;

    const result = await DeviceAPI.deleteSensor(selectedSensor.id);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: 'Sensor deleted successfully',
      });
      setIsDeleteSensorOpen(false);
      setSelectedSensor(null);
      if (selectedDevice) {
        loadDeviceSensors(selectedDevice.device_mac);
      }
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to delete sensor',
        variant: 'destructive'
      });
    }
  };

  const handlePushConfig = async (deviceId: string) => {
    const result = await DeviceAPI.pushConfigToDevice(deviceId);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: '✅ Configuration pushed to device via MQTT!',
      });
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to push configuration',
        variant: 'destructive'
      });
    }
  };

  // Modal openers
  const openAddDevice = () => {
    resetDeviceForm();
    setIsAddDeviceOpen(true);
  };

  const openEditDevice = (device: Device) => {
    setSelectedDevice(device);
    setDeviceForm({
      device_id: device.device_mac,
      device_name: device.device_name,
      location: device.location || '',
      status: device.status,
      device_type: device.device_type || 'ESP32 SF500',
      firmware_version: device.firmware_version || 'v2.0'
    });
    setIsEditDeviceOpen(true);
  };

  const openViewDevice = async (device: Device) => {
    setSelectedDevice(device);
    await loadDeviceSensors(device.device_mac);
    setIsViewDeviceOpen(true);
  };

  const openConfigureSensors = async (device: Device) => {
    setSelectedDevice(device);
    await loadDeviceSensors(device.device_mac);
    setIsConfigureSensorsOpen(true);
  };

  const openAddSensor = () => {
    resetSensorForm();
    setIsAddSensorOpen(true);
  };

  const openEditSensor = (sensor: DeviceSensor) => {
    setSelectedSensor(sensor);
    setSensorForm({
      sensor_name: sensor.sensor_name,
      sensor_type: sensor.sensor_type,
      modbus_id: sensor.modbus_id,
      modbus_function: sensor.modbus_function,
      register_start: sensor.register_start,
      register_count: sensor.register_count,
      location: sensor.location || '',
      enabled: sensor.enabled,
      config_json: sensor.config_json
    });
    setIsEditSensorOpen(true);
  };

  const openDeleteDevice = (device: Device) => {
    setSelectedDevice(device);
    setIsDeleteDeviceOpen(true);
  };

  const openDeleteSensor = (sensor: DeviceSensor) => {
    setSelectedSensor(sensor);
    setIsDeleteSensorOpen(true);
  };

  // Form reset functions
  const resetDeviceForm = () => {
    setDeviceForm({
      device_id: '',
      device_name: '',
      location: '',
      status: 'pending',
      device_type: 'ESP32 SF500',
      firmware_version: 'v2.0 (Dynamic Config)'
    });
  };

  const resetSensorForm = () => {
    setSensorForm({
      sensor_name: '',
      sensor_type: 'EC Sensor',
      modbus_id: 1,
      modbus_function: 3,
      register_start: 0,
      register_count: 1,
      location: '',
      enabled: true,
      config_json: null
    });
  };

  // Sensor type change handler - auto-fill defaults
  const handleSensorTypeChange = (type: SensorType) => {
    const template = SENSOR_TEMPLATES[type];
    setSensorForm(prev => ({
      ...prev,
      sensor_type: type,
      modbus_function: template.defaultFunction,
      register_start: template.defaultRegisterStart,
      register_count: template.defaultRegisterCount
    }));
  };

  // Helper functions
  const getStatusBadge = (status: string) => {
    const colors = {
      online: 'bg-green-100 text-green-800 border-green-300',
      offline: 'bg-red-100 text-red-800 border-red-300',
      pending: 'bg-orange-100 text-orange-800 border-orange-300',
      maintenance: 'bg-yellow-100 text-yellow-800 border-yellow-300'
    };
    
    const icons = {
      online: <Wifi className="h-3 w-3" />,
      offline: <WifiOff className="h-3 w-3" />,
      pending: <Clock className="h-3 w-3" />,
      maintenance: <Settings className="h-3 w-3" />
    };

    return (
      <Badge className={`${colors[status as keyof typeof colors] || colors.offline} flex items-center gap-1`}>
        {icons[status as keyof typeof icons]}
        {status.charAt(0).toUpperCase() + status.slice(1)}
      </Badge>
    );
  };

  const getSensorTypeIcon = (type: string) => {
    const template = SENSOR_TEMPLATES[type as SensorType];
    return template ? template.icon : '🔧';
  };

  const formatTimestamp = (timestamp?: string) => {
    if (!timestamp) return 'Never';
    
    const date = new Date(timestamp);
    const now = new Date();
    const diffMs = now.getTime() - date.getTime();
    const diffMins = Math.floor(diffMs / 60000);
    
    if (diffMins < 1) return 'Just now';
    if (diffMins < 60) return `${diffMins} mins ago`;
    if (diffMins < 1440) return `${Math.floor(diffMins / 60)} hours ago`;
    return date.toLocaleDateString();
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <div>
              <CardTitle className="text-2xl font-bold flex items-center gap-2">
                <Activity className="h-6 w-6 text-teal-600" />
                📱 Device Management
              </CardTitle>
              <CardDescription>
                Manage ESP32 devices and their sensor configurations
              </CardDescription>
            </div>
            <Button
              onClick={openAddDevice}
              className="bg-teal-600 hover:bg-teal-700"
            >
              <Plus className="h-4 w-4 mr-2" />
              Add New Device
            </Button>
          </div>
        </CardHeader>
      </Card>

      {/* Filters */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg flex items-center gap-2">
            <Filter className="h-5 w-5" />
            Filters
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {/* Location Filter */}
            <div className="space-y-2">
              <Label>Location</Label>
              <Select value={locationFilter} onValueChange={setLocationFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All Locations" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Locations</SelectItem>
                  {locations.map(loc => (
                    <SelectItem key={loc} value={loc}>{loc}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            {/* Status Filter */}
            <div className="space-y-2">
              <Label>Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="online">Online</SelectItem>
                  <SelectItem value="offline">Offline</SelectItem>
                  <SelectItem value="pending">Pending</SelectItem>
                  <SelectItem value="maintenance">Maintenance</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Search */}
            <div className="space-y-2">
              <Label>Search</Label>
              <div className="relative">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-gray-500" />
                <Input
                  placeholder="Device name, MAC, or IP..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="pl-8"
                />
              </div>
            </div>
          </div>

          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={applyFilters}
              className="flex items-center gap-2"
            >
              <Filter className="h-4 w-4" />
              Apply Filter
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={clearFilters}
              className="flex items-center gap-2"
            >
              <X className="h-4 w-4" />
              Clear Filter
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Device List */}
      <Card>
        <CardHeader>
          <div className="flex justify-between items-center">
            <CardTitle className="text-lg">
              🌐 All Devices ({filteredDevices.length})
            </CardTitle>
            <div className="flex gap-2">
              <Button
                variant={viewMode === 'table' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setViewMode('table')}
              >
                <LayoutList className="h-4 w-4" />
              </Button>
              <Button
                variant={viewMode === 'cards' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setViewMode('cards')}
              >
                <LayoutGrid className="h-4 w-4" />
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={loadDevices}
              >
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-center py-8">Loading devices...</div>
          ) : viewMode === 'table' ? (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Device Name / MAC</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Sensors</TableHead>
                    <TableHead>Location</TableHead>
                    <TableHead>Last Seen</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredDevices.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-8 text-gray-500">
                        No devices found. Add a new device to get started.
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredDevices.map((device) => (
                      <TableRow key={device.device_mac}>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <Activity className="h-4 w-4 text-teal-600" />
                            <div>
                              <div className="font-medium">{device.device_name}</div>
                              <div className="text-sm text-gray-500 font-mono">{DeviceAPI.formatMacAddress(device.device_mac)}</div>
                            </div>
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">
                          {device.device_type || 'ESP32 SF500'}
                        </TableCell>
                        <TableCell>
                          {getStatusBadge(device.status)}
                        </TableCell>
                        <TableCell>
                          <Badge variant="secondary" className="font-mono">
                            {device.sensors?.[0]?.count || 0} sensors
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-1 text-sm">
                            <MapPin className="h-3 w-3" />
                            {device.location || 'Not Set'}
                          </div>
                        </TableCell>
                        <TableCell className="text-sm">
                          {formatTimestamp(device.last_seen)}
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openViewDevice(device)}
                              title="View Details"
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openEditDevice(device)}
                              title="Edit Device"
                            >
                              <Edit className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => openConfigureSensors(device)}
                              title="Configure Sensors"
                            >
                              <Settings className="h-4 w-4" />
                            </Button>
                          </div>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
          ) : (
            // Card View
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredDevices.map((device) => (
                <Card key={device.device_mac} className="hover:shadow-lg transition-shadow">
                  <CardHeader>
                    <div className="flex items-center justify-between">
                      <CardTitle className="text-lg flex items-center gap-2">
                        <Activity className="h-5 w-5 text-teal-600" />
                        {device.device_name}
                      </CardTitle>
                      {getStatusBadge(device.status)}
                    </div>
                    <CardDescription className="font-mono text-xs">
                      {DeviceAPI.formatMacAddress(device.device_mac)}
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-3">
                    <div className="space-y-2 text-sm">
                      <div className="flex items-center gap-2">
                        <Settings className="h-4 w-4 text-gray-500" />
                        <span>{device.sensors?.[0]?.count || 0} Sensors</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <MapPin className="h-4 w-4 text-gray-500" />
                        <span>{device.location || 'Not Set'}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <Clock className="h-4 w-4 text-gray-500" />
                        <span>{formatTimestamp(device.last_seen)}</span>
                      </div>
                    </div>
                    <div className="flex gap-2 pt-2">
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => openViewDevice(device)}
                      >
                        <Eye className="h-4 w-4 mr-1" />
                        View
                      </Button>
                      <Button
                        variant="outline"
                        size="sm"
                        className="flex-1"
                        onClick={() => openConfigureSensors(device)}
                      >
                        <Settings className="h-4 w-4 mr-1" />
                        Configure
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Device Modal */}
      <Dialog open={isAddDeviceOpen} onOpenChange={setIsAddDeviceOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plus className="h-5 w-5" />
              📱 Register New Device
            </DialogTitle>
            <DialogDescription>
              ℹ️ The device will auto-register when it first connects. You can also manually register it here.
            </DialogDescription>
          </DialogHeader>
          
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="device_id">Device MAC Address *</Label>
              <Input
                id="device_id"
                placeholder="34EAE7F0701C"
                value={deviceForm.device_id}
                onChange={(e) => setDeviceForm({...deviceForm, device_id: e.target.value.toUpperCase()})}
                maxLength={12}
              />
              <p className="text-xs text-gray-500">Example: 34EAE7F0701C (12 hex characters, no colons)</p>
            </div>

            <div className="space-y-2">
              <Label htmlFor="device_name">Device Name *</Label>
              <Input
                id="device_name"
                placeholder="ESP32 Greenhouse A"
                value={deviceForm.device_name}
                onChange={(e) => setDeviceForm({...deviceForm, device_name: e.target.value})}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="location">Location</Label>
              <Input
                id="location"
                placeholder="Greenhouse A"
                value={deviceForm.location}
                onChange={(e) => setDeviceForm({...deviceForm, location: e.target.value})}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="device_type">Device Type</Label>
              <Input
                id="device_type"
                value={deviceForm.device_type || 'ESP32 SF500'}
                onChange={(e) => setDeviceForm({...deviceForm, device_type: e.target.value})}
              />
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddDeviceOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleAddDevice} className="bg-teal-600 hover:bg-teal-700">
              💾 Register Device
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Configure Sensors Modal */}
      <Dialog open={isConfigureSensorsOpen} onOpenChange={setIsConfigureSensorsOpen}>
        <DialogContent className="max-w-4xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Settings className="h-5 w-5" />
              ⚙️ Configure Sensors: {selectedDevice?.device_name} ({selectedDevice?.device_mac && DeviceAPI.formatMacAddress(selectedDevice.device_mac)})
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex justify-between items-center">
              <h3 className="text-lg font-semibold">🔧 Configured Sensors ({deviceSensors.length})</h3>
              <Button onClick={openAddSensor} size="sm" className="bg-teal-600 hover:bg-teal-700">
                <Plus className="h-4 w-4 mr-2" />
                Add Sensor
              </Button>
            </div>

            {deviceSensors.length === 0 ? (
              <div className="text-center py-8 text-gray-500 border-2 border-dashed rounded-lg">
                <Settings className="h-12 w-12 mx-auto mb-2 text-gray-400" />
                <p>No sensors configured yet.</p>
                <p className="text-sm">Click "Add Sensor" to get started.</p>
              </div>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>#</TableHead>
                    <TableHead>Sensor Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Modbus</TableHead>
                    <TableHead>Reg</TableHead>
                    <TableHead>Count</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deviceSensors.map((sensor, idx) => (
                    <TableRow key={sensor.id}>
                      <TableCell>{idx + 1}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span>{getSensorTypeIcon(sensor.sensor_type)}</span>
                          <div>
                            <div className="font-medium">{sensor.sensor_name}</div>
                            {sensor.location && (
                              <div className="text-xs text-gray-500">📍 {sensor.location}</div>
                            )}
                          </div>
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant="secondary">{sensor.sensor_type}</Badge>
                      </TableCell>
                      <TableCell className="font-mono">#{sensor.modbus_id}</TableCell>
                      <TableCell className="font-mono">{sensor.register_start}</TableCell>
                      <TableCell className="font-mono">{sensor.register_count}</TableCell>
                      <TableCell>
                        {sensor.enabled ? (
                          <Badge className="bg-green-100 text-green-800">✅ Active</Badge>
                        ) : (
                          <Badge className="bg-gray-100 text-gray-800">❌ Disabled</Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openEditSensor(sensor)}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openDeleteSensor(sensor)}
                          >
                            <Trash2 className="h-4 w-4 text-red-600" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </div>

          <DialogFooter className="flex justify-between">
            <Button variant="outline" onClick={() => setIsConfigureSensorsOpen(false)}>
              Close
            </Button>
            <div className="flex gap-2">
              <Button
                variant="outline"
                onClick={() => selectedDevice && handlePushConfig(selectedDevice.device_mac)}
                disabled={deviceSensors.length === 0}
              >
                <Send className="h-4 w-4 mr-2" />
                📤 Push Config to Device
              </Button>
            </div>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Add Sensor Modal */}
      <Dialog open={isAddSensorOpen} onOpenChange={setIsAddSensorOpen}>
        <DialogContent className="max-w-2xl max-h-[80vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Plus className="h-5 w-5" />
              🔧 Add Sensor to Device: {selectedDevice?.device_name}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="sensor_name">Sensor Name *</Label>
              <Input
                id="sensor_name"
                placeholder="pH Sensor - Main Tank"
                value={sensorForm.sensor_name}
                onChange={(e) => setSensorForm({...sensorForm, sensor_name: e.target.value})}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="sensor_type">Sensor Type *</Label>
              <Select
                value={sensorForm.sensor_type}
                onValueChange={(value) => handleSensorTypeChange(value as SensorType)}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {Object.entries(SENSOR_TEMPLATES).map(([key, template]) => (
                    <SelectItem key={key} value={key}>
                      {template.icon} {template.type} - {template.description}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <Card className="bg-gray-50">
              <CardHeader>
                <CardTitle className="text-sm">Modbus Configuration</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="space-y-2">
                  <Label htmlFor="modbus_id">Modbus Slave ID * [1-247]</Label>
                  <Input
                    id="modbus_id"
                    type="number"
                    min={1}
                    max={247}
                    value={sensorForm.modbus_id}
                    onChange={(e) => setSensorForm({...sensorForm, modbus_id: parseInt(e.target.value) || 1})}
                  />
                  <p className="text-xs text-orange-600">
                    ⚠️ Make sure this ID is unique on the device!
                  </p>
                </div>

                <div className="space-y-2">
                  <Label htmlFor="modbus_function">Modbus Function Code *</Label>
                  <Select
                    value={sensorForm.modbus_function.toString()}
                    onValueChange={(value) => setSensorForm({...sensorForm, modbus_function: parseInt(value) as 2 | 3 | 4})}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="3">Function 3 - Read Holding Registers (Sensors)</SelectItem>
                      <SelectItem value="2">Function 2 - Read Discrete Inputs</SelectItem>
                      <SelectItem value="4">Function 4 - Read Input Registers</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label htmlFor="register_start">Register Start *</Label>
                    <Input
                      id="register_start"
                      type="number"
                      min={0}
                      value={sensorForm.register_start}
                      onChange={(e) => setSensorForm({...sensorForm, register_start: parseInt(e.target.value) || 0})}
                    />
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor="register_count">Register Count *</Label>
                    <Input
                      id="register_count"
                      type="number"
                      min={1}
                      value={sensorForm.register_count}
                      onChange={(e) => setSensorForm({...sensorForm, register_count: parseInt(e.target.value) || 1})}
                    />
                  </div>
                </div>
              </CardContent>
            </Card>

            <div className="space-y-2">
              <Label htmlFor="sensor_location">Location/Description</Label>
              <Input
                id="sensor_location"
                placeholder="Main Tank"
                value={sensorForm.location}
                onChange={(e) => setSensorForm({...sensorForm, location: e.target.value})}
              />
            </div>

            <div className="flex items-center space-x-2">
              <Switch
                id="enabled"
                checked={sensorForm.enabled}
                onCheckedChange={(checked) => setSensorForm({...sensorForm, enabled: checked})}
              />
              <Label htmlFor="enabled">☑ Enabled (Device will read this sensor)</Label>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setIsAddSensorOpen(false)}>
              Cancel
            </Button>
            <Button onClick={() => handleAddSensor(false)} variant="outline">
              💾 Add Sensor
            </Button>
            <Button onClick={() => handleAddSensor(true)} className="bg-teal-600 hover:bg-teal-700">
              💾 Add & Push Config
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Device Dialog */}
      <AlertDialog open={isDeleteDeviceOpen} onOpenChange={setIsDeleteDeviceOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Device?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <strong>{selectedDevice?.device_name}</strong>?
              This will also delete all sensors configured for this device. This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteDevice}
              className="bg-red-600 hover:bg-red-700"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Sensor Dialog */}
      <AlertDialog open={isDeleteSensorOpen} onOpenChange={setIsDeleteSensorOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Sensor?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete <strong>{selectedSensor?.sensor_name}</strong>?
              This action cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteSensor}
              className="bg-red-600 hover:bg-red-700"
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default DeviceManagement;
