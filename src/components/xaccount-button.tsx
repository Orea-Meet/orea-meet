import { useEffect, useRef, useState } from 'react';
import { motion } from 'motion/react';
import { api } from '../lib/api';
import { UserProfile } from '../types';

const XACCOUNT_LOGO_URL = 'https://xps-global.site/logo.png';

interface XaccountSignInButtonProps {
  onSuccess: (user: UserProfile) => void;
  onError?: (error: string) => void;
  onStart?: () => void;
  className?: string;
  mode?: 'signin' | 'signup';
}

export function XaccountSignInButton({
  onSuccess,
  onError,
  onStart,
  className = '',
  mode = 'signin'
}: XaccountSignInButtonProps) {
  const [loading, setLoading] = useState(false);
  const [logoFailed, setLogoFailed] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);
  const claimSecretRef = useRef<string | undefined>(undefined);
  const completingRef = useRef(false);
  const isMountedRef = useRef(true);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  const onStartRef = useRef(onStart);
  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;
  onStartRef.current = onStart;

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const completeLoginRef = useRef<() => Promise<void>>(async () => {});
  completeLoginRef.current = async () => {
    if (completingRef.current) return;
    completingRef.current = true;
    const secret = claimSecretRef.current;
    claimSecretRef.current = undefined;
    try {
      const authRes = await api.xaccountComplete(secret);
      if (isMountedRef.current) {
        setLoading(false);
      }
      onSuccessRef.current(authRes.user);
    } catch (err: any) {
      if (isMountedRef.current) {
        setLoading(false);
      }
      onErrorRef.current?.(err?.message || 'Failed to complete Xaccount sign-in');
    } finally {
      completingRef.current = false;
    }
  };

  useEffect(() => {
    isMountedRef.current = true;

    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;

      if (event.data?.type === 'OAUTH_AUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        void completeLoginRef.current();
      } else if (event.data?.type === 'OAUTH_AUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        claimSecretRef.current = undefined;
        if (isMountedRef.current) setLoading(false);
        onErrorRef.current?.(event.data.error || 'Xaccount authentication failed');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      isMountedRef.current = false;
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, []);

  const handleXaccountClick = async () => {
    if (loading) return;
    onStartRef.current?.();
    setLoading(true);
    try {
      const { url, claimSecret } = await api.xaccountGetAuthUrl();
      claimSecretRef.current = claimSecret;

      const popup = window.open(url, 'xaccount_oauth_popup', 'width=600,height=700');
      if (!popup) {
        claimSecretRef.current = undefined;
        if (isMountedRef.current) setLoading(false);
        onErrorRef.current?.('Please allow popups for this site to sign in with Xaccount.');
        return;
      }

      popupRef.current = popup;
      stopPolling();
      let tickCount = 0;

      pollTimerRef.current = window.setInterval(async () => {
        tickCount += 1;
        const isClosed = popup.closed;

        // Poll status immediately on popup close, or every ~1.6s while open (handles COOP + blocked window.close)
        if (!isClosed && tickCount % 4 !== 0) {
          return;
        }

        try {
          const status = await api.xaccountGetStatus(claimSecretRef.current);
          if (status.error) {
            stopPolling();
            try {
              popup.close();
            } catch {
              // Ignore cross-origin close restrictions
            }
            popupRef.current = null;
            claimSecretRef.current = undefined;
            if (isMountedRef.current) setLoading(false);
            onErrorRef.current?.(status.error);
            return;
          }
          if (status.connected && !completingRef.current) {
            stopPolling();
            try {
              popup.close();
            } catch {
              // Ignore cross-origin close restrictions
            }
            popupRef.current = null;
            await completeLoginRef.current();
            return;
          }
        } catch {
          // Ignore transient status check errors while waiting
        }

        if (isClosed) {
          stopPolling();
          popupRef.current = null;
          claimSecretRef.current = undefined;
          if (isMountedRef.current) {
            setLoading(false);
          }
        }
      }, 400);
    } catch (err: any) {
      claimSecretRef.current = undefined;
      if (isMountedRef.current) setLoading(false);
      onErrorRef.current?.(err?.message || 'Failed to initiate Xaccount authentication');
    }
  };

  return (
    <div className="w-full">
      <motion.button
        type="button"
        id="btn-xaccount-oauth-signin"
        onClick={handleXaccountClick}
        disabled={loading}
        whileHover={{ scale: 1.015 }}
        whileTap={{ scale: 0.975 }}
        transition={{ duration: 0.12 }}
        className={`w-full h-12 rounded-xl bg-white dark:bg-[#141417] hover:bg-neutral-50 dark:hover:bg-[#1a1a1f] border border-black/10 dark:border-white/10 text-black dark:text-white font-medium text-xs sm:text-sm flex items-center justify-center gap-2.5 transition-colors select-none cursor-pointer touch-manipulation shadow-xs ${className}`}
      >
        {loading ? (
          <div className="w-4 h-4 border-2 border-black/30 dark:border-white/30 border-t-black dark:border-t-white rounded-full animate-spin" />
        ) : !logoFailed ? (
          <img
            src={XACCOUNT_LOGO_URL}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            onError={() => setLogoFailed(true)}
            className="w-4 h-4 rounded-sm object-contain shrink-0"
          />
        ) : (
          <span
            aria-hidden="true"
            className="w-4 h-4 rounded-sm bg-black dark:bg-white text-white dark:text-black text-[10px] font-bold flex items-center justify-center shrink-0"
          >
            X
          </span>
        )}
        <span>{mode === 'signup' ? 'Sign up with Xaccount' : 'Continue with Xaccount'}</span>
      </motion.button>
    </div>
  );
}
