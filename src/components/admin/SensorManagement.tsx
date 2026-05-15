import React, { useEffect, useState } from 'react';
import { 
  getAllSensors, 
  createSensor, 
  updateSensor, 
  deleteSensor,
  getUniqueDeviceIds,
  getUniqueLocations,
  getUniqueSensorTypes,
  DeviceSensor,
  SensorFormData
} from '@/lib/supabase';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Switch } from '@/components/ui/switch';
import { useToast } from '@/hooks/use-toast';
import {
  Settings,
  Plus,
  Pencil,
  Trash2,
  Eye,
  Filter,
  X,
  Activity,
  Zap,
  Droplet,
  Thermometer,
  Grid3x3,
  MapPin,
  Calendar,
  Clock,
  Table as TableIcon,
  LayoutGrid,
} from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';

const SensorManagement: React.FC = () => {
  const [sensors, setSensors] = useState<DeviceSensor[]>([]);
  const [filteredSensors, setFilteredSensors] = useState<DeviceSensor[]>([]);
  const [loading, setLoading] = useState(true);
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  
  // Filter states
  const [locationFilter, setLocationFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  
  // Filter options
  const [locations, setLocations] = useState<string[]>([]);
  const [sensorTypes, setSensorTypes] = useState<string[]>([]);
  const [deviceIds, setDeviceIds] = useState<string[]>([]);
  
  // Modal states
  const [isAddModalOpen, setIsAddModalOpen] = useState(false);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isViewModalOpen, setIsViewModalOpen] = useState(false);
  const [isDeleteDialogOpen, setIsDeleteDialogOpen] = useState(false);
  const [selectedSensor, setSelectedSensor] = useState<DeviceSensor | null>(null);
  
  // Form state
  const [formData, setFormData] = useState<SensorFormData>({
    device_id: '',
    device_name: '',
    sensor_name: '',
    sensor_type: 'EC Sensor',
    modbus_id: 1,
    modbus_function: 3,
    register_start: 0,
    register_count: 1,
    location: '',
    status: 'active',
    enabled: true
  });
  
  const { toast } = useToast();

  useEffect(() => {
    loadSensors();
    loadFilterOptions();
  }, []);

  useEffect(() => {
    applyFilters();
  }, [sensors, locationFilter, typeFilter, statusFilter, searchQuery]);

  const loadSensors = async () => {
    setLoading(true);
    const data = await getAllSensors();
    setSensors(data);
    setLoading(false);
  };

  const loadFilterOptions = async () => {
    const [locs, types, ids] = await Promise.all([
      getUniqueLocations(),
      getUniqueSensorTypes(),
      getUniqueDeviceIds()
    ]);
    setLocations(locs);
    setSensorTypes(types);
    setDeviceIds(ids);
  };

  const applyFilters = () => {
    let filtered = [...sensors];

    // Location filter
    if (locationFilter !== 'all') {
      filtered = filtered.filter(s => s.location === locationFilter);
    }

    // Type filter
    if (typeFilter !== 'all') {
      filtered = filtered.filter(s => s.sensor_type === typeFilter);
    }

    // Status filter
    if (statusFilter !== 'all') {
      filtered = filtered.filter(s => s.status === statusFilter);
    }

    // Search filter
    if (searchQuery.trim()) {
      const query = searchQuery.toLowerCase();
      filtered = filtered.filter(s => 
        s.sensor_name.toLowerCase().includes(query) ||
        s.device_id.toLowerCase().includes(query) ||
        s.modbus_id.toString().includes(query) ||
        (s.location && s.location.toLowerCase().includes(query))
      );
    }

    setFilteredSensors(filtered);
  };

  const clearFilters = () => {
    setLocationFilter('all');
    setTypeFilter('all');
    setStatusFilter('all');
    setSearchQuery('');
  };

  const handleAddSensor = async () => {
    if (!formData.sensor_name.trim() || !formData.device_id.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Please fill in all required fields',
        variant: 'destructive'
      });
      return;
    }

    if (formData.modbus_id < 1 || formData.modbus_id > 247) {
      toast({
        title: 'Validation Error',
        description: 'Modbus ID must be between 1 and 247',
        variant: 'destructive'
      });
      return;
    }

    const result = await createSensor(formData);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: 'Sensor added successfully',
      });
      setIsAddModalOpen(false);
      resetForm();
      loadSensors();
      loadFilterOptions();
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

    if (!formData.sensor_name.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Sensor name is required',
        variant: 'destructive'
      });
      return;
    }

    if (formData.modbus_id < 1 || formData.modbus_id > 247) {
      toast({
        title: 'Validation Error',
        description: 'Modbus ID must be between 1 and 247',
        variant: 'destructive'
      });
      return;
    }

    const result = await updateSensor(selectedSensor.id, formData);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: 'Sensor updated successfully',
      });
      setIsEditModalOpen(false);
      setSelectedSensor(null);
      resetForm();
      loadSensors();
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

    const result = await deleteSensor(selectedSensor.id);
    
    if (result.success) {
      toast({
        title: 'Success',
        description: 'Sensor deleted successfully',
      });
      setIsDeleteDialogOpen(false);
      setSelectedSensor(null);
      loadSensors();
    } else {
      toast({
        title: 'Error',
        description: result.error || 'Failed to delete sensor',
        variant: 'destructive'
      });
    }
  };

  const openAddModal = () => {
    resetForm();
    setIsAddModalOpen(true);
  };

  const openEditModal = (sensor: DeviceSensor) => {
    setSelectedSensor(sensor);
    setFormData({
      device_id: sensor.device_id,
      device_name: sensor.device_name || '',
      sensor_name: sensor.sensor_name,
      sensor_type: sensor.sensor_type,
      modbus_id: sensor.modbus_id,
      modbus_function: sensor.modbus_function,
      register_start: sensor.register_start,
      register_count: sensor.register_count,
      location: sensor.location || '',
      status: sensor.status,
      enabled: sensor.enabled
    });
    setIsEditModalOpen(true);
  };

  const openViewModal = (sensor: DeviceSensor) => {
    setSelectedSensor(sensor);
    setIsViewModalOpen(true);
  };

  const openDeleteDialog = (sensor: DeviceSensor) => {
    setSelectedSensor(sensor);
    setIsDeleteDialogOpen(true);
  };

  const resetForm = () => {
    setFormData({
      device_id: '',
      device_name: '',
      sensor_name: '',
      sensor_type: 'EC Sensor',
      modbus_id: 1,
      modbus_function: 3,
      register_start: 0,
      register_count: 1,
      location: '',
      status: 'active',
      enabled: true
    });
  };

  const getSensorTypeIcon = (type: string) => {
    if (type.toLowerCase().includes('ec')) return <Activity className="h-4 w-4" />;
    if (type.toLowerCase().includes('water') || type.toLowerCase().includes('level')) return <Droplet className="h-4 w-4" />;
    if (type.toLowerCase().includes('relay')) return <Zap className="h-4 w-4" />;
    if (type.toLowerCase().includes('temp')) return <Thermometer className="h-4 w-4" />;
    return <Settings className="h-4 w-4" />;
  };

  const getStatusBadge = (status: string) => {
    const colors = {
      active: 'bg-green-100 text-green-800 border-green-300',
      inactive: 'bg-gray-100 text-gray-800 border-gray-300',
      maintenance: 'bg-yellow-100 text-yellow-800 border-yellow-300',
      deleted: 'bg-red-100 text-red-800 border-red-300'
    };
    return (
      <Badge className={`${colors[status as keyof typeof colors] || colors.inactive}`}>
        {status.charAt(0).toUpperCase() + status.slice(1)}
      </Badge>
    );
  };

  const getSensorTypeBadge = (type: string) => {
    const colors: Record<string, string> = {
      'EC Sensor': 'bg-blue-100 text-blue-800 border-blue-300',
      'Water Level': 'bg-cyan-100 text-cyan-800 border-cyan-300',
      'Relay Module': 'bg-purple-100 text-purple-800 border-purple-300',
      'Temperature': 'bg-orange-100 text-orange-800 border-orange-300',
      'pH Sensor': 'bg-green-100 text-green-800 border-green-300'
    };
    return (
      <Badge className={`${colors[type] || 'bg-gray-100 text-gray-800 border-gray-300'} flex items-center gap-1`}>
        {getSensorTypeIcon(type)}
        {type}
      </Badge>
    );
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <Settings className="h-6 w-6 text-blue-600" />
              <div>
                <CardTitle>Sensor Management</CardTitle>
                <CardDescription>Configure and manage your Modbus sensors dynamically</CardDescription>
              </div>
            </div>
            <Button onClick={openAddModal} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              <Plus className="h-4 w-4 mr-2" />
              Add New Sensor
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
          {/* Filter Row 1 */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
            <div>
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

            <div>
              <Label>Sensor Type</Label>
              <Select value={typeFilter} onValueChange={setTypeFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All Types" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Types</SelectItem>
                  {sensorTypes.map(type => (
                    <SelectItem key={type} value={type}>{type}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Status</Label>
              <Select value={statusFilter} onValueChange={setStatusFilter}>
                <SelectTrigger>
                  <SelectValue placeholder="All Status" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">All Status</SelectItem>
                  <SelectItem value="active">Active</SelectItem>
                  <SelectItem value="inactive">Inactive</SelectItem>
                  <SelectItem value="maintenance">Maintenance</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div>
              <Label>Search</Label>
              <Input
                placeholder="Search by name, device ID, or Modbus ID..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
              />
            </div>
          </div>

          {/* Filter Actions */}
          <div className="flex items-center gap-2">
            <Button onClick={applyFilters}>
              <Filter className="h-4 w-4 mr-2" />
              Apply Filter
            </Button>
            <Button onClick={clearFilters} variant="outline">
              <X className="h-4 w-4 mr-2" />
              Clear Filter
            </Button>
            <div className="ml-auto flex items-center gap-2">
              <span className="text-sm text-gray-600">View:</span>
              <Button
                variant={viewMode === 'table' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setViewMode('table')}
              >
                <TableIcon className="h-4 w-4" />
              </Button>
              <Button
                variant={viewMode === 'cards' ? 'default' : 'outline'}
                size="sm"
                onClick={() => setViewMode('cards')}
              >
                <LayoutGrid className="h-4 w-4" />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Sensor List */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle>All Sensors ({filteredSensors.length})</CardTitle>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <div className="text-center py-8">Loading sensors...</div>
          ) : filteredSensors.length === 0 ? (
            <div className="text-center py-8 text-gray-500">
              No sensors found. Add your first sensor to get started.
            </div>
          ) : viewMode === 'table' ? (
            <div className="rounded-md border">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Sensor ID/Name</TableHead>
                    <TableHead>Type</TableHead>
                    <TableHead>Device ID</TableHead>
                    <TableHead>Modbus ID</TableHead>
                    <TableHead>Location</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Enabled</TableHead>
                    <TableHead>Last Reading</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredSensors.map((sensor) => (
                    <TableRow key={sensor.id}>
                      <TableCell className="font-medium">
                        <div className="flex items-center gap-2">
                          {getSensorTypeIcon(sensor.sensor_type)}
                          <span className="text-blue-600 cursor-pointer hover:underline" onClick={() => openViewModal(sensor)}>
                            {sensor.sensor_name}
                          </span>
                        </div>
                      </TableCell>
                      <TableCell>{getSensorTypeBadge(sensor.sensor_type)}</TableCell>
                      <TableCell>
                        <span className="text-sm font-mono bg-gray-100 px-2 py-1 rounded">
                          {sensor.device_id}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono">
                          #{sensor.modbus_id}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1">
                          <MapPin className="h-3 w-3 text-gray-400" />
                          <span className="text-sm">{sensor.location || 'N/A'}</span>
                        </div>
                      </TableCell>
                      <TableCell>{getStatusBadge(sensor.status)}</TableCell>
                      <TableCell>
                        <Badge className={sensor.enabled ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}>
                          {sensor.enabled ? '✓ Enabled' : '✗ Disabled'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-1 text-sm text-gray-600">
                          <Clock className="h-3 w-3 text-gray-400" />
                          {sensor.last_reading_at 
                            ? formatDistanceToNow(new Date(sensor.last_reading_at), { addSuffix: true })
                            : 'Never'}
                        </div>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openViewModal(sensor)}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openEditModal(sensor)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => openDeleteDialog(sensor)}
                            className="text-red-600 hover:text-red-700"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
              {filteredSensors.map((sensor) => (
                <Card key={sensor.id} className="hover:shadow-md transition-shadow">
                  <CardHeader>
                    <div className="flex items-start justify-between">
                      <div className="flex items-center gap-2">
                        {getSensorTypeIcon(sensor.sensor_type)}
                        <CardTitle className="text-base">{sensor.sensor_name}</CardTitle>
                      </div>
                      {getStatusBadge(sensor.status)}
                    </div>
                    <CardDescription>{sensor.sensor_type}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-2">
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-600">Device:</span>
                      <span className="font-mono bg-gray-100 px-2 py-0.5 rounded text-xs">{sensor.device_id}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-600">Modbus ID:</span>
                      <Badge variant="outline" className="font-mono">#{sensor.modbus_id}</Badge>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-600">Location:</span>
                      <span>{sensor.location || 'N/A'}</span>
                    </div>
                    <div className="flex items-center justify-between text-sm">
                      <span className="text-gray-600">Last Reading:</span>
                      <span>
                        {sensor.last_reading_at 
                          ? formatDistanceToNow(new Date(sensor.last_reading_at), { addSuffix: true })
                          : 'Never'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 pt-2">
                      <Button size="sm" variant="outline" className="flex-1 border-slate-300" onClick={() => openViewModal(sensor)}>
                        <Eye className="h-3 w-3 mr-1" />
                        View
                      </Button>
                      <Button size="sm" variant="outline" className="flex-1 border-slate-300" onClick={() => openEditModal(sensor)}>
                        <Pencil className="h-3 w-3 mr-1" />
                        Edit
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => openDeleteDialog(sensor)} className="text-red-600 hover:text-red-700">
                        <Trash2 className="h-3 w-3" />
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Add Sensor Modal */}
      <Dialog open={isAddModalOpen} onOpenChange={setIsAddModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Add New Sensor</DialogTitle>
            <DialogDescription>
              Configure a new Modbus sensor for your device
            </DialogDescription>
          </DialogHeader>
          
          <div className="grid gap-4 py-4">
            {/* Device Information */}
            <div className="space-y-4">
              <h4 className="font-semibold text-sm">Device Information</h4>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="device_id">Device ID *</Label>
                  <Select
                    value={formData.device_id}
                    onValueChange={(value) => setFormData({ ...formData, device_id: value })}
                  >
                    <SelectTrigger>
                      <SelectValue placeholder="Select or enter device ID" />
                    </SelectTrigger>
                    <SelectContent>
                      {deviceIds.map(id => (
                        <SelectItem key={id} value={id}>{id}</SelectItem>
                      ))}
                      <SelectItem value="new">+ New Device</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="device_name">Device Name</Label>
                  <Input
                    id="device_name"
                    value={formData.device_name}
                    onChange={(e) => setFormData({ ...formData, device_name: e.target.value })}
                    placeholder="e.g., Main Tank ESP32"
                  />
                </div>
              </div>
            </div>

            {/* Sensor Configuration */}
            <div className="space-y-4">
              <h4 className="font-semibold text-sm">Sensor Configuration</h4>
              <div>
                <Label htmlFor="sensor_name">Sensor Name *</Label>
                <Input
                  id="sensor_name"
                  value={formData.sensor_name}
                  onChange={(e) => setFormData({ ...formData, sensor_name: e.target.value })}
                  placeholder="e.g., EC Sensor - Tank A"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="sensor_type">Sensor Type *</Label>
                  <Select
                    value={formData.sensor_type}
                    onValueChange={(value) => setFormData({ ...formData, sensor_type: value })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="EC Sensor">EC Sensor</SelectItem>
                      <SelectItem value="Water Level">Water Level Sensor</SelectItem>
                      <SelectItem value="Relay Module">Relay Module</SelectItem>
                      <SelectItem value="Temperature">Temperature Sensor</SelectItem>
                      <SelectItem value="pH Sensor">pH Sensor</SelectItem>
                      <SelectItem value="Custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="location">Location</Label>
                  <Input
                    id="location"
                    value={formData.location}
                    onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                    placeholder="e.g., Greenhouse A"
                  />
                </div>
              </div>
            </div>

            {/* Modbus Configuration */}
            <div className="space-y-4">
              <h4 className="font-semibold text-sm">Modbus Configuration</h4>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="modbus_id">Modbus Slave ID * (1-247)</Label>
                  <Input
                    id="modbus_id"
                    type="number"
                    min="1"
                    max="247"
                    value={formData.modbus_id}
                    onChange={(e) => setFormData({ ...formData, modbus_id: parseInt(e.target.value) || 1 })}
                  />
                </div>
                <div>
                  <Label htmlFor="modbus_function">Function Code *</Label>
                  <Select
                    value={formData.modbus_function.toString()}
                    onValueChange={(value) => setFormData({ ...formData, modbus_function: parseInt(value) })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="2">2 - Read Discrete Inputs</SelectItem>
                      <SelectItem value="3">3 - Read Holding Registers</SelectItem>
                      <SelectItem value="5">5 - Write Single Coil</SelectItem>
                      <SelectItem value="15">15 - Write Multiple Coils</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="register_start">Register Start</Label>
                  <Input
                    id="register_start"
                    type="number"
                    min="0"
                    value={formData.register_start}
                    onChange={(e) => setFormData({ ...formData, register_start: parseInt(e.target.value) || 0 })}
                  />
                </div>
                <div>
                  <Label htmlFor="register_count">Register Count</Label>
                  <Input
                    id="register_count"
                    type="number"
                    min="1"
                    value={formData.register_count}
                    onChange={(e) => setFormData({ ...formData, register_count: parseInt(e.target.value) || 1 })}
                  />
                </div>
              </div>
            </div>

            {/* Status & Enabled */}
            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="status">Status</Label>
                <Select
                  value={formData.status}
                  onValueChange={(value: any) => setFormData({ ...formData, status: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                    <SelectItem value="maintenance">Maintenance</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="enabled" className="mb-2 block">Enabled</Label>
                <div className="flex items-center gap-2 h-10">
                  <Switch
                    id="enabled"
                    checked={formData.enabled || false}
                    onCheckedChange={(checked) => setFormData({ ...formData, enabled: checked })}
                  />
                  <span className="text-sm text-gray-600">
                    {formData.enabled ? 'Sensor will be read by ESP32' : 'Sensor will be skipped'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" className="border-slate-300" onClick={() => setIsAddModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleAddSensor} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              <Plus className="h-4 w-4 mr-2" />
              Save Sensor
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Edit Sensor Modal */}
      <Dialog open={isEditModalOpen} onOpenChange={setIsEditModalOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Edit Sensor</DialogTitle>
            <DialogDescription>
              Update sensor configuration
            </DialogDescription>
          </DialogHeader>
          
          <div className="grid gap-4 py-4">
            {/* Same form as Add Modal */}
            <div className="space-y-4">
              <h4 className="font-semibold text-sm">Sensor Configuration</h4>
              <div>
                <Label htmlFor="edit_sensor_name">Sensor Name *</Label>
                <Input
                  id="edit_sensor_name"
                  value={formData.sensor_name}
                  onChange={(e) => setFormData({ ...formData, sensor_name: e.target.value })}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="edit_sensor_type">Sensor Type *</Label>
                  <Select
                    value={formData.sensor_type}
                    onValueChange={(value) => setFormData({ ...formData, sensor_type: value })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="EC Sensor">EC Sensor</SelectItem>
                      <SelectItem value="Water Level">Water Level Sensor</SelectItem>
                      <SelectItem value="Relay Module">Relay Module</SelectItem>
                      <SelectItem value="Temperature">Temperature Sensor</SelectItem>
                      <SelectItem value="pH Sensor">pH Sensor</SelectItem>
                      <SelectItem value="Custom">Custom</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div>
                  <Label htmlFor="edit_location">Location</Label>
                  <Input
                    id="edit_location"
                    value={formData.location}
                    onChange={(e) => setFormData({ ...formData, location: e.target.value })}
                  />
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h4 className="font-semibold text-sm">Modbus Configuration</h4>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="edit_modbus_id">Modbus Slave ID * (1-247)</Label>
                  <Input
                    id="edit_modbus_id"
                    type="number"
                    min="1"
                    max="247"
                    value={formData.modbus_id}
                    onChange={(e) => setFormData({ ...formData, modbus_id: parseInt(e.target.value) || 1 })}
                  />
                </div>
                <div>
                  <Label htmlFor="edit_modbus_function">Function Code *</Label>
                  <Select
                    value={formData.modbus_function.toString()}
                    onValueChange={(value) => setFormData({ ...formData, modbus_function: parseInt(value) })}
                  >
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="2">2 - Read Discrete Inputs</SelectItem>
                      <SelectItem value="3">3 - Read Holding Registers</SelectItem>
                      <SelectItem value="5">5 - Write Single Coil</SelectItem>
                      <SelectItem value="15">15 - Write Multiple Coils</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label htmlFor="edit_register_start">Register Start</Label>
                  <Input
                    id="edit_register_start"
                    type="number"
                    min="0"
                    value={formData.register_start}
                    onChange={(e) => setFormData({ ...formData, register_start: parseInt(e.target.value) || 0 })}
                  />
                </div>
                <div>
                  <Label htmlFor="edit_register_count">Register Count</Label>
                  <Input
                    id="edit_register_count"
                    type="number"
                    min="1"
                    value={formData.register_count}
                    onChange={(e) => setFormData({ ...formData, register_count: parseInt(e.target.value) || 1 })}
                  />
                </div>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-4">
              <div>
                <Label htmlFor="edit_status">Status</Label>
                <Select
                  value={formData.status}
                  onValueChange={(value: any) => setFormData({ ...formData, status: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                    <SelectItem value="maintenance">Maintenance</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label htmlFor="edit_enabled" className="mb-2 block">Enabled</Label>
                <div className="flex items-center gap-2 h-10">
                  <Switch
                    id="edit_enabled"
                    checked={formData.enabled || false}
                    onCheckedChange={(checked) => setFormData({ ...formData, enabled: checked })}
                  />
                  <span className="text-sm text-gray-600">
                    {formData.enabled ? 'Sensor will be read by ESP32' : 'Sensor will be skipped'}
                  </span>
                </div>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" className="border-slate-300" onClick={() => setIsEditModalOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleEditSensor} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View Sensor Modal */}
      <Dialog open={isViewModalOpen} onOpenChange={setIsViewModalOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Sensor Details</DialogTitle>
            <DialogDescription>
              View complete sensor configuration
            </DialogDescription>
          </DialogHeader>
          
          {selectedSensor && (
            <div className="space-y-4 py-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label className="text-gray-600">Sensor Name</Label>
                  <p className="font-medium">{selectedSensor.sensor_name}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Sensor Type</Label>
                  <div className="mt-1">{getSensorTypeBadge(selectedSensor.sensor_type)}</div>
                </div>
                <div>
                  <Label className="text-gray-600">Device ID</Label>
                  <p className="font-mono text-sm bg-gray-100 px-2 py-1 rounded inline-block">{selectedSensor.device_id}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Device Name</Label>
                  <p className="font-medium">{selectedSensor.device_name || 'N/A'}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Modbus ID</Label>
                  <p className="font-mono">#{selectedSensor.modbus_id}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Function Code</Label>
                  <p className="font-mono">{selectedSensor.modbus_function}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Register Start</Label>
                  <p className="font-mono">{selectedSensor.register_start}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Register Count</Label>
                  <p className="font-mono">{selectedSensor.register_count}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Location</Label>
                  <p>{selectedSensor.location || 'N/A'}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Status</Label>
                  <div className="mt-1">{getStatusBadge(selectedSensor.status)}</div>
                </div>
                <div>
                  <Label className="text-gray-600">Enabled</Label>
                  <div className="mt-1">
                    <Badge className={selectedSensor.enabled ? 'bg-green-100 text-green-800' : 'bg-gray-100 text-gray-600'}>
                      {selectedSensor.enabled ? '✓ Enabled' : '✗ Disabled'}
                    </Badge>
                  </div>
                </div>
                <div>
                  <Label className="text-gray-600">Installation Date</Label>
                  <p>{new Date(selectedSensor.installation_date).toLocaleString()}</p>
                </div>
                <div>
                  <Label className="text-gray-600">Last Reading</Label>
                  <p>
                    {selectedSensor.last_reading_at 
                      ? formatDistanceToNow(new Date(selectedSensor.last_reading_at), { addSuffix: true })
                      : 'Never'}
                  </p>
                </div>
              </div>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" className="border-slate-300" onClick={() => setIsViewModalOpen(false)}>
              Close
            </Button>
            <Button onClick={() => {
              setIsViewModalOpen(false);
              if (selectedSensor) openEditModal(selectedSensor);
            }}>
              Edit Sensor
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={isDeleteDialogOpen} onOpenChange={setIsDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Sensor?</AlertDialogTitle>
            <AlertDialogDescription>
              Are you sure you want to delete "{selectedSensor?.sensor_name}"?
              <br /><br />
              This will:
              <ul className="list-disc pl-6 mt-2 space-y-1">
                <li>Remove sensor from configuration</li>
                <li>ESP32 will stop reading this sensor</li>
                <li>Historical data in sensor_metrics will NOT be deleted</li>
              </ul>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDeleteSensor}
              className="bg-red-600 hover:bg-red-700"
            >
              <Trash2 className="h-4 w-4 mr-2" />
              Yes, Delete Sensor
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default SensorManagement;
