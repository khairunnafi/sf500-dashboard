import React, { useState, useEffect, useRef } from 'react';
import { STORAGE_KEYS } from '@/lib/storage-keys';
import { useNavigate } from 'react-router-dom';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useToast } from '@/hooks/use-toast';
import { QrCode, Radio, FileEdit, ChevronRight, Loader2, Camera, X, Wifi, CheckCircle2, XCircle, AlertCircle, MailWarning } from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import { supabase } from '@/lib/supabase';
import { userFacingError, logError } from '@/lib/errors';
import { queryClient } from '@/lib/queryClient';

const DeviceRegistration: React.FC = () => {
  const navigate = useNavigate();
  const { toast } = useToast();
  
  const [selectedMethod, setSelectedMethod] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [deviceNotFound, setDeviceNotFound] = useState(false);
  const qrCodeRef = useRef<Html5Qrcode | null>(null);
  const scannerContainerRef = useRef<HTMLDivElement>(null);
  
  // WiFi Hotspot Provisioning state
  const [isOnHotspot, setIsOnHotspot] = useState(false);
  const [isCheckingConnection, setIsCheckingConnection] = useState(false);
  const [isProvisioning, setIsProvisioning] = useState(false);
  const [provisioningStatus, setProvisioningStatus] = useState<string>('idle');
  const [wifiSSID, setWifiSSID] = useState('');
  const [wifiPassword, setWifiPassword] = useState('');
  const [deviceName, setDeviceName] = useState<string>('');
  
  // Form state
  const [formData, setFormData] = useState({
    device_mac: '',
    device_name: '',
    location: '',
    device_type: 'ESP32 SF500',
    firmware_version: ''
  });

  const handleMethodSelect = (method: string) => {
    setSelectedMethod(method);
  };

  const handleInputChange = (field: string, value: string) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    setDeviceNotFound(false);
  };

  const validateMacAddress = (mac: string): boolean => {
    // Accept both formats: 34EAE7F0701C or 34:EA:E7:F0:70:1C
    const withoutColons = mac.replace(/:/g, '');
    return /^[0-9A-Fa-f]{12}$/.test(withoutColons);
  };

  const normalizeMacForQuery = (mac: string): string | null => {
    const cleaned = mac.replace(/[^0-9A-Fa-f]/g, '').toLowerCase();
    if (cleaned.length !== 12) return null;
    return cleaned.match(/.{2}/g)?.join(':') ?? null;
  };

  // Normalize device name for comparison: lowercase and normalize underscores/hyphens
  const normalizeDeviceName = (name: string): string => {
    return name.trim().toLowerCase().replace(/[-_]/g, '_'); // Convert hyphens to underscores for consistency
  };

  const handleRegisterDevice = async () => {
    // Validation
    if (!formData.device_mac.trim() && !formData.device_name.trim()) {
      toast({
        title: 'Validation Error',
        description: 'Device name is required',
        variant: 'destructive'
      });
      return;
    }

    // If MAC is provided, validate it
    if (formData.device_mac.trim() && !validateMacAddress(formData.device_mac)) {
      toast({
        title: 'Invalid MAC Address',
        description: 'Please enter a valid MAC address (12 hex characters)',
        variant: 'destructive'
      });
      return;
    }

    setLoading(true);

    try {
      // Get current user
      const { data: { user } } = await supabase.auth.getUser();
      
      if (!user) {
        toast({
          title: 'Authentication Error',
          description: 'Please log in again',
          variant: 'destructive'
        });
        setLoading(false);
        return;
      }

      // Search for device in device_management by MAC or name
      const normalizedMac = formData.device_mac.trim() ? normalizeMacForQuery(formData.device_mac) : null;
      if (formData.device_mac.trim() && !normalizedMac) {
        toast({
          title: 'Invalid MAC Address',
          description: 'Please enter a valid MAC address (12 hex characters)',
          variant: 'destructive'
        });
        setLoading(false);
        return;
      }
      
      // Search for device - handle case-insensitive and underscore/hyphen variations
      let existingDevice = null;
      let deviceError = null;

      if (normalizedMac) {
        // Search by MAC address (exact match)
        const { data, error } = await supabase
          .from('device_management')
          .select('*')
          .eq('mac', normalizedMac)
          .maybeSingle();
        existingDevice = data;
        deviceError = error;
      } else if (formData.device_name.trim()) {
        // Search by device name (case-insensitive, handles underscores/hyphens)
        const normalizedInput = normalizeDeviceName(formData.device_name);
        
        // Fetch devices and compare normalized names
        const { data: devices, error } = await supabase
          .from('device_management')
          .select('*');
        
        if (error) {
          deviceError = error;
        } else if (devices) {
          // Find device with matching normalized name
          existingDevice = devices.find(device => {
            if (!device.device) return false;
            const normalizedDbName = normalizeDeviceName(device.device);
            return normalizedDbName === normalizedInput;
          }) || null;
        }
      }

      if (deviceError || !existingDevice) {
        setDeviceNotFound(true);
        setLoading(false);
        return;
      }

      setDeviceNotFound(false);

      // Link device to user profile (user_profiles.device array). Determine
      // whether this is genuinely the user's FIRST device before touching
      // anything — that's what decides whether it's safe to hijack their
      // active device selection below. Default to "has devices" (the safe,
      // no-switch branch) if the profile fetch fails, since we can't be
      // certain otherwise.
      let hadDevicesBefore = true;
      try {
        const { data: profileData, error: profileError } = await supabase
          .from('user_profiles')
          .select('device')
          .eq('user_id', user.id)
          .maybeSingle();

        if (profileError) {
          console.error('❌ Failed to load user profile devices:', profileError);
        } else {
          const currentDevices: string[] = Array.isArray(profileData?.device) ? profileData?.device.filter(Boolean) : [];
          hadDevicesBefore = currentDevices.length > 0;
          const deviceName = existingDevice.device?.trim();
          const alreadyLinked = deviceName
            ? currentDevices.some((name) => typeof name === 'string' && name.toLowerCase() === deviceName.toLowerCase())
            : currentDevices.includes(existingDevice.mac);

          if (deviceName && !alreadyLinked) {
            const updatedDevices = [...currentDevices, deviceName];
            const { error: updateDeviceError } = await supabase
              .from('user_profiles')
              .update({ device: updatedDevices, updated_at: new Date().toISOString() })
              .eq('user_id', user.id);

            if (updateDeviceError) {
              console.error('❌ Failed to link device to user profile:', updateDeviceError);
              toast({
                title: 'Device Linked Locally',
                description: 'Device saved locally, but failed to update your profile devices.',
              });
            }
          }
        }
      } catch (profileLinkError) {
        console.error('❌ Unexpected error linking device to profile:', profileLinkError);
      }

      queryClient.invalidateQueries({ queryKey: ['currentUserProfile'] });
      window.dispatchEvent(new Event('device-registered'));

      if (!hadDevicesBefore) {
        // First device ever for this user — safe to make it their active
        // selection and take them straight into the dashboard.
        localStorage.setItem(STORAGE_KEYS.SELECTED_DEVICE_MAC, existingDevice.mac);
        localStorage.setItem(STORAGE_KEYS.SELECTED_DEVICE_NAME, existingDevice.device);
        window.dispatchEvent(new Event('device-selected'));

        toast({
          title: 'Device Selected',
          description: `${existingDevice.device?.replace(/_/g, '-')} is ready to use on the dashboard.`,
        });

        // Use React Router navigation so it respects the /sf500 basename in production
        // and avoids hard-refreshing to the wrong path.
        setTimeout(() => {
          navigate('/dashboard');
        }, 1200);
      } else {
        // User already has at least one other device — linking a new one
        // must never silently switch them away from whatever they're
        // actively viewing/operating. Just confirm the link; they can
        // switch to it themselves from the device list when ready.
        toast({
          title: 'Device Linked',
          description: `${existingDevice.device?.replace(/_/g, '-')} was added to your account. Switch to it from your device list when you're ready.`,
        });
        setLoading(false);
      }

    } catch (error: any) {
      logError('DeviceRegistration', error);
      toast({
        title: 'Error',
        description: userFacingError(error),
        variant: 'destructive'
      });
      setLoading(false);
    }
  };

  const handleSkip = async () => {
    const { data: { user } } = await supabase.auth.getUser();
    if (user) {
      localStorage.setItem(`${STORAGE_KEYS.ONBOARDING_SKIPPED_PREFIX}${user.id}`, 'true');
    }
    navigate('/dashboard');
  };

  // Check if user is connected to device hotspot
  const checkHotspotConnection = async () => {
    setIsCheckingConnection(true);
    
    try {
      // Try to fetch device info from hotspot
      // Device should serve a simple API at 192.168.4.1
      const response = await fetch('http://192.168.4.1/api/info', {
        method: 'GET',
        headers: {
          'Content-Type': 'application/json',
        },
        // Add timeout to avoid long waits if not on hotspot
        signal: AbortSignal.timeout(3000)
      });

      if (response.ok) {
        const data = await response.json();
        setDeviceName(data.device_name || data.name || 'SF500 Device');
        setIsOnHotspot(true);
        setProvisioningStatus('idle');
      } else {
        setIsOnHotspot(false);
      }
    } catch (error: any) {
      // If we can't reach 192.168.4.1, user is not on hotspot
      // Check if we're on a 192.168.4.x network as fallback
      try {
        // Try to detect if we're on the hotspot network
        // This is a best-effort check
        const testResponse = await fetch('http://192.168.4.1/', {
          method: 'GET',
          signal: AbortSignal.timeout(2000)
        });
        if (testResponse.ok || testResponse.status === 0) {
          setIsOnHotspot(true);
          setDeviceName('SF500 Device');
        } else {
          setIsOnHotspot(false);
        }
      } catch {
        setIsOnHotspot(false);
      }
    } finally {
      setIsCheckingConnection(false);
    }
  };

  // Provision WiFi credentials via hotspot
  const handleProvisionWiFi = async () => {
    if (!wifiSSID || !wifiPassword) {
      toast({
        title: 'Validation Error',
        description: 'Please enter both SSID and password',
        variant: 'destructive'
      });
      return;
    }

    setIsProvisioning(true);
    setProvisioningStatus('connecting');

    try {
      // Send WiFi credentials to device
      const response = await fetch('http://192.168.4.1/api/provision', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          ssid: wifiSSID,
          password: wifiPassword
        }),
        signal: AbortSignal.timeout(10000) // 10 second timeout
      });

      if (response.ok) {
        const data = await response.json();
        setProvisioningStatus('success');
        toast({
          title: 'WiFi Credentials Sent',
          description: 'Device is connecting to WiFi. The hotspot will turn off once connected.',
        });

        // Poll for connection status
        let attempts = 0;
        const maxAttempts = 30; // 30 seconds max
        const checkInterval = setInterval(async () => {
          attempts++;
          try {
            const statusResponse = await fetch('http://192.168.4.1/api/status', {
              method: 'GET',
              signal: AbortSignal.timeout(2000)
            });
            
            if (!statusResponse.ok) {
              // If we can't reach the device, it might have disconnected from hotspot
              // This could mean it successfully connected to WiFi
              clearInterval(checkInterval);
              setProvisioningStatus('success');
              setIsProvisioning(false);
              toast({
                title: 'Device Connected!',
                description: 'Device has connected to WiFi and will register itself automatically.',
              });
              return;
            }

            const statusData = await statusResponse.json();
            if (statusData.status === 'connected' || statusData.status === 'got_ip') {
              clearInterval(checkInterval);
              setProvisioningStatus('success');
              setIsProvisioning(false);
              toast({
                title: 'WiFi Connected!',
                description: 'Device is now connected to WiFi and will register itself.',
              });
            } else if (statusData.status?.startsWith('failed:')) {
              clearInterval(checkInterval);
              setProvisioningStatus('failed');
              setIsProvisioning(false);
              toast({
                title: 'Connection Failed',
                description: statusData.status.replace('failed:', ''),
                variant: 'destructive'
              });
            }
          } catch (error) {
            // If we can't reach device after a few attempts, assume it connected
            if (attempts >= 5) {
              clearInterval(checkInterval);
              setProvisioningStatus('success');
              setIsProvisioning(false);
              toast({
                title: 'Device Connected!',
                description: 'Device has connected to WiFi and will register itself automatically.',
              });
            }
          }

          if (attempts >= maxAttempts) {
            clearInterval(checkInterval);
            setIsProvisioning(false);
            toast({
              title: 'Timeout',
              description: 'Waiting for device connection timed out. Please check if device connected to WiFi.',
              variant: 'destructive'
            });
          }
        }, 1000);
      } else {
        const errorData = await response.json().catch(() => ({}));
        throw new Error(errorData.message || 'Failed to send WiFi credentials');
      }
    } catch (error: any) {
      logError('DeviceProvisioning', error);
      setProvisioningStatus('failed');
      setIsProvisioning(false);
      toast({
        title: 'Provisioning Failed',
        description: 'Failed to send WiFi credentials. Make sure you are connected to the device hotspot.',
        variant: 'destructive'
      });
    }
  };

  // Check connection when nearby method is selected
  useEffect(() => {
    if (selectedMethod === 'nearby') {
      checkHotspotConnection();
      // Check periodically if user connects to hotspot
      const interval = setInterval(() => {
        if (!isOnHotspot && !isCheckingConnection) {
          checkHotspotConnection();
        }
      }, 3000); // Check every 3 seconds

      return () => clearInterval(interval);
    }
  }, [selectedMethod, isOnHotspot, isCheckingConnection]);

  const startQRScanner = async () => {
    if (!scannerContainerRef.current) return;

    try {
      const qrCode = new Html5Qrcode('qr-reader');
      qrCodeRef.current = qrCode;

      await qrCode.start(
        { facingMode: 'environment' }, // Use back camera
        {
          fps: 10,
          qrbox: { width: 250, height: 250 },
          aspectRatio: 1.0,
        },
        (decodedText) => {
          // QR code scanned successfully
          handleQRCodeScanned(decodedText);
        },
        (errorMessage) => {
          // Ignore scanning errors (they're frequent during scanning)
        }
      );

      setIsScanning(true);
    } catch (err: any) {
      console.error('Error starting QR scanner:', err);
      toast({
        title: 'Camera Error',
        description: err.message || 'Failed to access camera. Please check permissions.',
        variant: 'destructive'
      });
    }
  };

  const stopQRScanner = async () => {
    if (qrCodeRef.current) {
      try {
        await qrCodeRef.current.stop();
        await qrCodeRef.current.clear();
      } catch (err) {
        console.error('Error stopping QR scanner:', err);
      }
      qrCodeRef.current = null;
    }
    setIsScanning(false);
  };

  const handleQRCodeScanned = (qrData: string) => {
    // Stop scanning once we get a result
    stopQRScanner();

    try {
      // Try to parse as JSON first (in case QR contains structured data)
      let parsedData: any = null;
      try {
        parsedData = JSON.parse(qrData);
      } catch {
        // Not JSON, treat as plain text
      }

      // Extract device information from QR code
      // Could be: MAC address, device name, or JSON with device info
      const updatedFormData = { ...formData };
      
      if (parsedData) {
        // If it's JSON, extract MAC or device name
        if (parsedData.mac || parsedData.device_mac) {
          updatedFormData.device_mac = parsedData.mac || parsedData.device_mac;
        }
        if (parsedData.device_name || parsedData.device) {
          updatedFormData.device_name = parsedData.device_name || parsedData.device;
        }
      } else {
        // Plain text - could be MAC address or device name
        const cleaned = qrData.trim();
        
        // Check if it looks like a MAC address
        if (validateMacAddress(cleaned)) {
          updatedFormData.device_mac = cleaned;
        } else {
          // Assume it's a device name
          updatedFormData.device_name = cleaned;
        }
      }

      // Update form data
      setFormData(updatedFormData);

      toast({
        title: 'QR Code Scanned',
        description: 'Device information extracted. Click "Register Device" to continue.',
      });

      // Switch to manual entry view to show the filled form
      setSelectedMethod('manual');
    } catch (error: any) {
      toast({
        title: 'Error',
        description: 'Failed to parse QR code data. Please try again or use manual entry.',
        variant: 'destructive'
      });
    }
  };

  // Cleanup scanner when component unmounts or method changes
  useEffect(() => {
    return () => {
      if (qrCodeRef.current) {
        stopQRScanner();
      }
    };
  }, []);

  // Stop scanner when switching away from QR method
  useEffect(() => {
    if (selectedMethod !== 'qr' && isScanning) {
      stopQRScanner();
    }
  }, [selectedMethod, isScanning]);

  return (
    <div className="min-h-screen relative overflow-hidden bg-gradient-to-br from-slate-100 to-slate-200">
      {/* Decorative Elements */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <div className="absolute top-0 right-0 w-96 h-96 bg-white/20 rounded-full blur-3xl transform translate-x-1/2 -translate-y-1/2"></div>
        <div className="absolute bottom-0 left-0 w-96 h-96 bg-primary/10 rounded-full blur-3xl transform -translate-x-1/2 translate-y-1/2"></div>
      </div>

      <div className="relative z-10 flex flex-col items-center justify-center min-h-screen px-4 py-8">
        
        {/* Header */}
        <div className="text-center mb-8 max-w-md">
          <h1 className="text-4xl font-bold text-foreground mb-2">
            Add your device
          </h1>
          <p className="text-muted-foreground text-sm font-medium">
            Choose a method to add new devices
          </p>
        </div>

        {/* Method Selection Cards (if no method selected) */}
        {!selectedMethod && (
          <div className="w-full max-w-md space-y-4 mb-6">
            
            {/* Scan QR Code Option */}
            <Card 
              className="bg-white border-border shadow-md hover:shadow-lg transition-all duration-300 cursor-pointer hover:scale-[1.02] hover:bg-primary hover:text-primary-foreground active:bg-primary active:text-primary-foreground"
              onClick={() => handleMethodSelect('qr')}
            >
              <CardContent className="flex items-center gap-4 p-6 group">
                <div className="flex-shrink-0 w-12 h-12 rounded-full bg-primary group-hover:bg-primary-foreground group-active:bg-primary-foreground flex items-center justify-center shadow-md transition-colors">
                  <QrCode className="h-6 w-6 text-primary-foreground group-hover:text-primary group-active:text-primary transition-colors" />
                </div>
                <div className="flex-1">
                  <h3 className="text-lg font-semibold text-foreground group-hover:text-primary-foreground group-active:text-primary-foreground mb-1 transition-colors">Scan QR Code</h3>
                  <p className="text-sm text-muted-foreground group-hover:text-primary-foreground/80 group-active:text-primary-foreground/80 transition-colors">Scan the QR Code to add to a device</p>
                </div>
                <ChevronRight className="h-5 w-5 text-muted-foreground group-hover:text-primary-foreground group-active:text-primary-foreground transition-colors" />
              </CardContent>
            </Card>

            {/* Nearby Devices Option */}
            <Card 
              className="bg-white border-border shadow-md hover:shadow-lg transition-all duration-300 cursor-pointer hover:scale-[1.02] hover:bg-primary hover:text-primary-foreground active:bg-primary active:text-primary-foreground"
              onClick={() => handleMethodSelect('nearby')}
            >
              <CardContent className="flex items-center gap-4 p-6 group">
                <div className="flex-shrink-0 w-12 h-12 rounded-full bg-primary group-hover:bg-primary-foreground group-active:bg-primary-foreground flex items-center justify-center shadow-md transition-colors">
                  <Radio className="h-6 w-6 text-primary-foreground group-hover:text-primary group-active:text-primary transition-colors" />
                </div>
                <div className="flex-1">
                  <h3 className="text-lg font-semibold text-foreground group-hover:text-primary-foreground group-active:text-primary-foreground mb-1 transition-colors">Nearby Devices</h3>
                  <p className="text-sm text-muted-foreground group-hover:text-primary-foreground/80 group-active:text-primary-foreground/80 transition-colors">Find nearby devices that you can connect to</p>
                </div>
                <ChevronRight className="h-5 w-5 text-muted-foreground group-hover:text-primary-foreground group-active:text-primary-foreground transition-colors" />
              </CardContent>
            </Card>

            {/* Manual Entry Option */}
            <Card 
              className="bg-white border-border shadow-md hover:shadow-lg transition-all duration-300 cursor-pointer hover:scale-[1.02] hover:bg-primary hover:text-primary-foreground active:bg-primary active:text-primary-foreground"
              onClick={() => handleMethodSelect('manual')}
            >
              <CardContent className="flex items-center gap-4 p-6 group">
                <div className="flex-shrink-0 w-12 h-12 rounded-full bg-primary group-hover:bg-primary-foreground group-active:bg-primary-foreground flex items-center justify-center shadow-md transition-colors">
                  <FileEdit className="h-6 w-6 text-primary-foreground group-hover:text-primary group-active:text-primary transition-colors" />
                </div>
                <div className="flex-1">
                  <h3 className="text-lg font-semibold text-foreground group-hover:text-primary-foreground group-active:text-primary-foreground mb-1 transition-colors">Manual Entry</h3>
                  <p className="text-sm text-muted-foreground group-hover:text-primary-foreground/80 group-active:text-primary-foreground/80 transition-colors">Add devices manually for compatibility</p>
                </div>
                <ChevronRight className="h-5 w-5 text-muted-foreground group-hover:text-primary-foreground group-active:text-primary-foreground transition-colors" />
              </CardContent>
            </Card>
          </div>
        )}

        {/* Manual Entry Form (if manual method selected) */}
        {selectedMethod === 'manual' && (
          <div className="w-full max-w-md space-y-6 animate-in fade-in duration-500">
            
            {/* Back Button */}
            <button
              type="button"
              onClick={() => setSelectedMethod(null)}
              className="text-sm text-foreground hover:text-primary focus:text-primary transition-colors underline-offset-4 hover:underline mb-2 inline-flex items-center gap-2"
            >
              ← Back
            </button>

            {/* Form Card */}
            <Card className="bg-white/95 backdrop-blur-sm border-0 shadow-lg">
              <CardContent className="p-8 space-y-6">
                
                {/* Header */}
                <div className="text-center mb-6">
                  <h2 className="text-2xl font-bold text-foreground mb-2">Register Device</h2>
                  <p className="text-sm text-muted-foreground">Link an existing device to your account</p>
                </div>

                {/* Form Fields */}
                <div className="space-y-5">
                  
                  {/* Device Name */}
                  <div className="space-y-2">
                    <Label htmlFor="device_name" className="text-sm font-semibold text-foreground">
                      Device Name
                    </Label>
                    <Input
                      id="device_name"
                      placeholder="ESP32-A83524"
                      value={formData.device_name}
                      onChange={(e) => handleInputChange('device_name', e.target.value)}
                      className="h-12 rounded-xl border-border bg-muted focus:bg-card focus:border-primary transition-all"
                    />
                    <p className="text-xs text-muted-foreground">Enter device name</p>
                  </div>

                </div>

                {/* Action Buttons */}
                <div className="space-y-3 pt-4">
                  <Button
                    onClick={handleRegisterDevice}
                    disabled={loading}
                    className="w-full h-14 rounded-xl text-base font-semibold shadow-lg hover:shadow-xl transition-all duration-300 bg-emerald-600 hover:bg-emerald-700 text-white active:bg-emerald-700 disabled:opacity-50"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="mr-2 h-5 w-5 animate-spin" />
                        Registering...
                      </>
                    ) : (
                      'Register Device'
                    )}
                  </Button>

                  {deviceNotFound && (
                    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3">
                      <MailWarning className="h-5 w-5 text-amber-600 mt-0.5 flex-shrink-0" />
                      <div>
                        <p className="text-sm font-semibold text-amber-800">Device not registered</p>
                        <p className="text-xs text-amber-700 mt-0.5">
                          This device hasn't been added to the system yet. Please contact your administrator to register it first.
                        </p>
                      </div>
                    </div>
                  )}
                </div>

              </CardContent>
            </Card>
          </div>
        )}

        {/* QR Code Scanner */}
        {selectedMethod === 'qr' && (
          <div className="w-full max-w-md space-y-6 animate-in fade-in duration-500">
            <button
              type="button"
              onClick={() => {
                stopQRScanner();
                setSelectedMethod(null);
              }}
              className="text-sm text-foreground hover:text-primary focus:text-primary transition-colors underline-offset-4 hover:underline mb-2 inline-flex items-center gap-2"
            >
              ← Back
            </button>
            
            <Card className="bg-white/95 backdrop-blur-sm border-0 shadow-lg">
              <CardContent className="p-6 space-y-4">
                <div className="text-center mb-4">
                  <h2 className="text-2xl font-bold text-foreground mb-2">QR Code Scanner</h2>
                  <p className="text-sm text-muted-foreground">Point your camera at the QR code</p>
                </div>

                {/* Scanner Container */}
                <div className="relative">
                  <div 
                    id="qr-reader" 
                    ref={scannerContainerRef}
                    className="w-full rounded-xl overflow-hidden bg-black"
                    style={{ minHeight: '300px' }}
                  ></div>
                  
                  {!isScanning && (
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-900/80 rounded-xl">
                      <div className="text-center text-white">
                        <Camera className="h-12 w-12 mx-auto mb-3 opacity-50" />
                        <p className="text-sm">Camera not started</p>
                      </div>
                    </div>
                  )}
                </div>

                {/* Scanner Controls */}
                <div className="flex gap-3">
                  {!isScanning ? (
                    <Button
                      onClick={startQRScanner}
                      className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white"
                    >
                      <Camera className="h-4 w-4 mr-2" />
                      Start Scanner
                    </Button>
                  ) : (
                    <Button
                      onClick={stopQRScanner}
                      variant="destructive"
                      className="flex-1"
                    >
                      <X className="h-4 w-4 mr-2" />
                      Stop Scanner
                    </Button>
                  )}
                  <Button
                    onClick={() => {
                      stopQRScanner();
                      setSelectedMethod('manual');
                    }}
                    variant="outline"
                    className="flex-1 border-slate-300"
                  >
                    Use Manual Entry
                  </Button>
                </div>

                <p className="text-xs text-center text-muted-foreground">
                  The scanner will automatically detect device ID from QR code
                </p>
              </CardContent>
            </Card>
          </div>
        )}

        {/* Nearby Devices BLE Scanning */}
        {selectedMethod === 'nearby' && (
          <div className="w-full max-w-md space-y-6 animate-in fade-in duration-500">
            <button
              type="button"
              onClick={() => {
                setSelectedMethod(null);
                setIsOnHotspot(false);
                setWifiSSID('');
                setWifiPassword('');
                setProvisioningStatus('idle');
                setDeviceName('');
              }}
              className="text-sm text-foreground hover:text-primary focus:text-primary transition-colors underline-offset-4 hover:underline mb-2 inline-flex items-center gap-2"
            >
              ← Back
            </button>
            
            <Card className="bg-white/95 backdrop-blur-sm border-0 shadow-lg">
              <CardContent className="p-8 space-y-6">
                <div className="text-center mb-6">
                  <h2 className="text-2xl font-bold text-foreground mb-2">Nearby Devices</h2>
                  <p className="text-sm text-muted-foreground">Connect to device WiFi hotspot to configure</p>
                </div>

                {/* Checking Connection Status */}
                {isCheckingConnection && (
                  <div className="text-center py-4">
                    <Loader2 className="h-6 w-6 animate-spin text-primary mx-auto mb-2" />
                    <p className="text-sm text-muted-foreground">Checking connection to device...</p>
                  </div>
                )}

                {/* Not Connected to Hotspot - Show Instructions */}
                {!isOnHotspot && !isCheckingConnection && (
                  <div className="space-y-4">
                    <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                      <div className="flex items-start gap-3">
                        <Wifi className="h-5 w-5 text-blue-600 mt-0.5" />
                        <div className="flex-1">
                          <p className="text-sm font-medium text-blue-800 mb-2">Connect to Device Hotspot</p>
                          <ol className="text-xs text-blue-700 space-y-1.5 list-decimal list-inside">
                            <li>Make sure your SF500 device is powered on</li>
                            <li>Go to your device WiFi settings</li>
                            <li>Look for a WiFi network starting with <span className="font-semibold">"sf500-"</span></li>
                            <li>Connect to that network (no password required)</li>
                            <li>Return to this page - it will detect the connection automatically</li>
                          </ol>
                        </div>
                      </div>
                    </div>

                    <Button
                      onClick={checkHotspotConnection}
                      disabled={isCheckingConnection}
                      className="w-full h-11 bg-primary text-primary-foreground hover:bg-primary/90"
                    >
                      {isCheckingConnection ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Checking...
                        </>
                      ) : (
                        <>
                          <Radio className="h-4 w-4 mr-2" />
                          Check Connection
                        </>
                      )}
                    </Button>
                  </div>
                )}

                {/* Connected to Hotspot - Show WiFi Form */}
                {isOnHotspot && (
                  <div className="space-y-4 pt-4 border-t border-slate-200">
                    {deviceName && (
                      <div className="bg-slate-50 rounded-lg p-4 space-y-2">
                        <p className="text-sm font-semibold text-foreground">Device Information:</p>
                        <p className="text-xs text-muted-foreground">Name: {deviceName}</p>
                        <p className="text-xs text-slate-500 mt-2 italic">
                          Device will register itself to your account once connected to WiFi.
                        </p>
                      </div>
                    )}

                    <div>
                      <Label htmlFor="wifi-ssid" className="text-sm font-medium text-foreground">
                        WiFi SSID *
                      </Label>
                      <Input
                        id="wifi-ssid"
                        type="text"
                        value={wifiSSID}
                        onChange={(e) => setWifiSSID(e.target.value)}
                        placeholder="Enter WiFi network name"
                        className="mt-1.5 border-slate-300"
                        disabled={isProvisioning || provisioningStatus === 'success'}
                      />
                    </div>

                    <div>
                      <Label htmlFor="wifi-password" className="text-sm font-medium text-foreground">
                        WiFi Password *
                      </Label>
                      <Input
                        id="wifi-password"
                        type="password"
                        value={wifiPassword}
                        onChange={(e) => setWifiPassword(e.target.value)}
                        placeholder="Enter WiFi password"
                        className="mt-1.5 border-slate-300"
                        disabled={isProvisioning || provisioningStatus === 'success'}
                      />
                    </div>

                    {/* Connection Status Display */}
                    {provisioningStatus !== 'idle' && (
                      <div className={`rounded-lg p-4 ${
                        provisioningStatus === 'success' 
                          ? 'bg-green-50 border border-green-200' 
                          : provisioningStatus === 'failed' 
                          ? 'bg-red-50 border border-red-200'
                          : 'bg-blue-50 border border-blue-200'
                      }`}>
                        <div className="flex items-center gap-3">
                          {provisioningStatus === 'success' ? (
                            <CheckCircle2 className="h-5 w-5 text-green-600" />
                          ) : provisioningStatus === 'failed' ? (
                            <XCircle className="h-5 w-5 text-red-600" />
                          ) : (
                            <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
                          )}
                          <div>
                            <p className={`text-sm font-medium ${
                              provisioningStatus === 'success' 
                                ? 'text-green-800' 
                                : provisioningStatus === 'failed' 
                                ? 'text-red-800'
                                : 'text-blue-800'
                            }`}>
                              {provisioningStatus === 'connecting' && 'Connecting to WiFi...'}
                              {provisioningStatus === 'success' && 'Connected to WiFi!'}
                              {provisioningStatus === 'failed' && 'Connection Failed'}
                            </p>
                            {provisioningStatus === 'success' && (
                              <p className="text-xs text-green-700 mt-1">
                                Device is now connected. The hotspot will turn off and the device will register itself automatically.
                              </p>
                            )}
                            {provisioningStatus === 'failed' && (
                              <p className="text-xs text-red-700 mt-1">
                                Please check your WiFi credentials and try again.
                              </p>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    <Button
                      onClick={handleProvisionWiFi}
                      disabled={!wifiSSID || !wifiPassword || isProvisioning || provisioningStatus === 'success'}
                      className="w-full h-11 bg-primary text-primary-foreground hover:bg-primary/90"
                    >
                      {isProvisioning ? (
                        <>
                          <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                          Connecting...
                        </>
                      ) : provisioningStatus === 'success' ? (
                        <>
                          <CheckCircle2 className="h-4 w-4 mr-2" />
                          Connected
                        </>
                      ) : (
                        <>
                          <Wifi className="h-4 w-4 mr-2" />
                          Save & Connect
                        </>
                      )}
                    </Button>

                    <p className="text-xs text-amber-600 text-center italic">
                      After success, this hotspot will turn off.
                    </p>
                  </div>
                )}

                {/* Manual Entry Fallback */}
                {!isOnHotspot && !isCheckingConnection && (
                  <div className="pt-4 border-t border-slate-200">
                    <button
                      type="button"
                      onClick={() => setSelectedMethod('manual')}
                      className="text-sm text-foreground hover:text-primary focus:text-primary transition-colors underline-offset-4 hover:underline inline-flex items-center justify-center gap-2 w-full"
                    >
                      Use Manual Entry Instead
                    </button>
                  </div>
                )}
              </CardContent>
            </Card>
          </div>
        )}

        {/* Skip Link */}
        {!selectedMethod && (
          <button
            type="button"
            onClick={handleSkip}
            className="mt-6 text-sm text-foreground hover:text-primary focus:text-primary transition-colors underline-offset-4 hover:underline"
          >
            Go to dashboard →
          </button>
        )}

      </div>
    </div>
  );
};

export default DeviceRegistration;
