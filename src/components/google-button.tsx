import React, { useState, useEffect } from 'react';
import { motion } from 'motion/react';
import { api } from '../lib/api';
import { UserProfile } from '../types';

interface GoogleSignInButtonProps {
  onSuccess: (user: UserProfile) => void;
  onError?: (error: string) => void;
  onStart?: () => void;
  className?: string;
  mode?: 'signin' | 'signup';
}

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: {
            client_id: string;
            callback: (response: { credential: string }) => void;
            auto_select?: boolean;
          }) => void;
          prompt: () => void;
          renderButton: (
            element: HTMLElement,
            options: {
              theme?: 'outline' | 'filled_blue' | 'filled_black';
              size?: 'large' | 'medium' | 'small';
              width?: number | string;
              text?: 'signin_with' | 'signup_with' | 'continue_with';
              shape?: 'rectangular' | 'pill' | 'circle' | 'square';
            }
          ) => void;
        };
        oauth2: {
          initTokenClient: (config: {
            client_id: string;
            scope: string;
            callback: (tokenResponse: { access_token: string; error?: string }) => void;
          }) => { requestAccessToken: () => void };
        };
      };
    };
  }
}

let isGsiInitialized = false;
let gsiLoadPromise: Promise<void> | null = null;

function loadGoogleGsiScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Sign-In is only available in the browser.'));
  }
  if (window.google?.accounts?.oauth2 || window.google?.accounts?.id) {
    return Promise.resolve();
  }
  if (gsiLoadPromise) {
    return gsiLoadPromise;
  }

  gsiLoadPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://accounts.google.com/gsi/client"]');
    if (existing) {
      if (window.google?.accounts?.oauth2 || window.google?.accounts?.id) {
        resolve();
        return;
      }
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => {
        gsiLoadPromise = null;
        reject(new Error('Failed to load Google Sign-In script.'));
      }, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve();
    script.onerror = () => {
      gsiLoadPromise = null;
      reject(new Error('Failed to load Google Sign-In script. Please check your network or ad blocker.'));
    };
    document.head.appendChild(script);
  });

  return gsiLoadPromise;
}

export function GoogleSignInButton({ onSuccess, onError, onStart, className = '', mode = 'signin' }: GoogleSignInButtonProps) {
  const [loading, setLoading] = useState(false);
  const metaEnv = (import.meta as unknown as { env?: { VITE_GOOGLE_CLIENT_ID?: string } }).env;
  const clientId = metaEnv?.VITE_GOOGLE_CLIENT_ID || '';

  // Keep latest callbacks in refs so we don't re-initialize on every render
  const onSuccessRef = React.useRef(onSuccess);
  const onErrorRef = React.useRef(onError);
  const onStartRef = React.useRef(onStart);
  const isMountedRef = React.useRef(true);
  onSuccessRef.current = onSuccess;
  onErrorRef.current = onError;
  onStartRef.current = onStart;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  const ensureGsiInitialized = () => {
    if (clientId && window.google?.accounts?.id && !isGsiInitialized) {
      try {
        window.google.accounts.id.initialize({
          client_id: clientId,
          callback: async (response) => {
            if (response?.credential) {
              if (isMountedRef.current) setLoading(true);
              try {
                const authRes = await api.googleAuth({ credential: response.credential });
                onSuccessRef.current(authRes.user);
              } catch (err: any) {
                onErrorRef.current?.(err.message || 'Google authentication failed');
              } finally {
                if (isMountedRef.current) setLoading(false);
              }
            }
          }
        });
        isGsiInitialized = true;
      } catch (err) {
        console.warn('Google Identity initialize warning:', err);
      }
    }
  };

  const handleGoogleClick = async () => {
    onStartRef.current?.();
    if (!clientId) {
      onErrorRef.current?.('Google Sign-In is not configured (missing VITE_GOOGLE_CLIENT_ID). Please continue as Guest.');
      return;
    }

    setLoading(true);
    try {
      await loadGoogleGsiScript();
      ensureGsiInitialized();

      if (window.google?.accounts?.oauth2) {
        const client = window.google.accounts.oauth2.initTokenClient({
          client_id: clientId,
          scope: 'email profile openid',
          callback: async (tokenResponse) => {
            if (tokenResponse.error || !tokenResponse.access_token) {
              if (isMountedRef.current) setLoading(false);
              onErrorRef.current?.(tokenResponse.error || 'Google authentication was cancelled');
              return;
            }
            try {
              const authRes = await api.googleAuth({
                access_token: tokenResponse.access_token
              });
              onSuccessRef.current(authRes.user);
            } catch (err: any) {
              onErrorRef.current?.(err.message || 'Google sign-in verification failed');
            } finally {
              if (isMountedRef.current) setLoading(false);
            }
          }
        });
        client.requestAccessToken();
      } else if (window.google?.accounts?.id) {
        window.google.accounts.id.prompt();
      } else {
        throw new Error('Google Identity Services SDK failed to initialize. Please try again.');
      }
    } catch (err: any) {
      if (isMountedRef.current) setLoading(false);
      onErrorRef.current?.(err.message || 'Failed to initiate Google authentication');
    }
  };

  return (
    <div className="w-full">
      <motion.button
        type="button"
        id="btn-google-oauth-signin"
        onClick={handleGoogleClick}
        disabled={loading}
        whileHover={{ scale: 1.015 }}
        whileTap={{ scale: 0.975 }}
        transition={{ duration: 0.12 }}
        className={`w-full h-12 rounded-xl bg-white dark:bg-[#141417] hover:bg-neutral-50 dark:hover:bg-[#1a1a1f] border border-black/10 dark:border-white/10 text-black dark:text-white font-medium text-xs sm:text-sm flex items-center justify-center gap-2.5 transition-colors select-none cursor-pointer touch-manipulation shadow-xs ${className}`}
      >
        {loading ? (
          <div className="w-4 h-4 border-2 border-black/30 dark:border-white/30 border-t-black dark:border-t-white rounded-full animate-spin" />
        ) : (
          <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
            <path
              fill="#4285F4"
              d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
            />
            <path
              fill="#34A853"
              d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
            />
            <path
              fill="#FBBC05"
              d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
            />
            <path
              fill="#EA4335"
              d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
            />
          </svg>
        )}
        <span>{mode === 'signup' ? 'Sign up with Google' : 'Continue with Google'}</span>
      </motion.button>
    </div>
  );
}
