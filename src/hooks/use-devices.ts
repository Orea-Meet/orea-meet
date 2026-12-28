import { useState, useEffect, useCallback, useRef } from 'react';

export interface DeviceCapabilities {
  hasCamera: boolean | null;
  hasMicrophone: boolean | null;
  cameraPermission: 'granted' | 'prompt' | 'denied' | 'unknown';
  micPermission: 'granted' | 'prompt' | 'denied' | 'unknown';
  isLoading: boolean;
}

export function useDeviceCapabilities(): DeviceCapabilities {
  const [capabilities, setCapabilities] = useState<DeviceCapabilities>({
    hasCamera: null,
    hasMicrophone: null,
    cameraPermission: 'unknown',
    micPermission: 'unknown',
    isLoading: true,
  });
  const mountedRef = useRef(true);
  const permStatusesRef = useRef<PermissionStatus[]>([]);

  const checkDevices = useCallback(async () => {
    try {
      if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) {
        if (mountedRef.current) {
          setCapabilities(prev => ({
            ...prev,
            hasCamera: false,
            hasMicrophone: false,
            isLoading: false
          }));
        }
        return;
      }

      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!mountedRef.current) return;
      const hasCamera = devices.some(d => d.kind === 'videoinput');
      const hasMicrophone = devices.some(d => d.kind === 'audioinput');

      let cameraPermission: 'granted' | 'prompt' | 'denied' | 'unknown' = 'unknown';
      let micPermission: 'granted' | 'prompt' | 'denied' | 'unknown' = 'unknown';

      // Clear previous permission listeners before re-attaching
      permStatusesRef.current.forEach((p) => { p.onchange = null; });
      permStatusesRef.current = [];

      // Use Permissions API if supported
      if (navigator.permissions && navigator.permissions.query) {
        try {
          const camPerm = await navigator.permissions.query({ name: 'camera' as PermissionName });
          if (!mountedRef.current) return;
          cameraPermission = camPerm.state as 'granted' | 'prompt' | 'denied';
          camPerm.onchange = () => {
            if (mountedRef.current) {
              setCapabilities(prev => ({ ...prev, cameraPermission: camPerm.state as any }));
            }
          };
          permStatusesRef.current.push(camPerm);
        } catch {
          // fallback
        }
        try {
          const micPerm = await navigator.permissions.query({ name: 'microphone' as PermissionName });
          if (!mountedRef.current) return;
          micPermission = micPerm.state as 'granted' | 'prompt' | 'denied';
          micPerm.onchange = () => {
            if (mountedRef.current) {
              setCapabilities(prev => ({ ...prev, micPermission: micPerm.state as any }));
            }
          };
          permStatusesRef.current.push(micPerm);
        } catch {
          // fallback
        }
      }

      if (mountedRef.current) {
        setCapabilities(prev => ({
          ...prev,
          hasCamera,
          hasMicrophone,
          cameraPermission,
          micPermission,
          isLoading: false
        }));
      }
    } catch (err) {
      console.warn("Failed to enumerate devices for capabilities check", err);
      if (mountedRef.current) {
        setCapabilities(prev => ({ ...prev, isLoading: false }));
      }
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void checkDevices();

    const mediaDevices = navigator.mediaDevices;
    if (mediaDevices && mediaDevices.addEventListener) {
      mediaDevices.addEventListener('devicechange', checkDevices);
    }

    return () => {
      mountedRef.current = false;
      permStatusesRef.current.forEach((p) => { p.onchange = null; });
      permStatusesRef.current = [];
      if (mediaDevices && mediaDevices.removeEventListener) {
        mediaDevices.removeEventListener('devicechange', checkDevices);
      }
    };
  }, [checkDevices]);

  return capabilities;
}
