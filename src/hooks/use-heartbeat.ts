import { useEffect } from 'react';
import { api, getStoredToken } from '../lib/api';

export function useHeartbeat() {
  useEffect(() => {
    if (getStoredToken()) {
      api.heartbeat().catch(() => {});
    }

    // Periodic heartbeat every 2.5 minutes (150,000ms)
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible' && getStoredToken()) {
        api.heartbeat().catch(() => {});
      }
    }, 150000);

    return () => clearInterval(interval);
  }, []);
}
