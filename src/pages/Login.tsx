import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import { User, AlertCircle } from 'lucide-react';
import { ThemeToggle } from '../components/theme-toggle';
import { GoogleSignInButton } from '../components/google-button';
import { XaccountSignInButton } from '../components/xaccount-button';
import { Footer } from '../components/footer';
import { PWAInstallButton } from '../components/install-button';
import { api, getStoredUser, getStoredToken, clearStoredAuth } from '../lib/api';
import { UserProfile } from '../types';

function getSafeRedirectPath(raw: string | null): string {
  if (!raw) return '/';
  const trimmed = raw.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//') || trimmed.startsWith('/\\')) {
    return '/';
  }
  return trimmed;
}

export function Login() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const redirectTarget = getSafeRedirectPath(searchParams.get('redirect') || searchParams.get('next'));

  const [currentUser, setCurrentUser] = useState<UserProfile | null>(() => getStoredUser());
  const [showGuestForm, setShowGuestForm] = useState(false);
  const [guestUsername, setGuestUsername] = useState('');
  const [isGuestLoading, setIsGuestLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(() => {
    const errParam = searchParams.get('error');
    if (!errParam) return null;
    if (errParam === 'invalid_oauth_state') return 'OAuth session expired. Please try signing in again.';
    if (errParam === 'token_exchange_failed') return 'Failed to verify OAuth authorization code.';
    if (errParam === 'userinfo_failed') return 'Could not retrieve your Xaccount profile.';
    return 'Authentication failed. Please try again.';
  });

  // Verify existing token with server before redirecting to prevent stale-token redirect loops
  useEffect(() => {
    const token = getStoredToken();
    if (!token) {
      if (currentUser) {
        clearStoredAuth();
        setCurrentUser(null);
      }
      return;
    }

    let cancelled = false;
    api.getMe()
      .then((verifiedUser) => {
        if (cancelled) return;
        if (verifiedUser) {
          setCurrentUser(verifiedUser);
          navigate(redirectTarget, { replace: true });
        } else {
          clearStoredAuth();
          setCurrentUser(null);
        }
      })
      .catch(() => {
        if (cancelled) return;
        clearStoredAuth();
        setCurrentUser(null);
      });

    return () => {
      cancelled = true;
    };
  }, [redirectTarget, navigate]);

  const handleGuestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!guestUsername.trim()) return;
    setIsGuestLoading(true);
    setAuthError(null);
    try {
      const res = await api.guestAuth(guestUsername.trim());
      setCurrentUser(res.user);
      navigate(redirectTarget, { replace: true });
    } catch (err: any) {
      setAuthError(err.message || 'Failed to create guest user');
    } finally {
      setIsGuestLoading(false);
    }
  };

  const handleGoogleSuccess = (user: UserProfile) => {
    setAuthError(null);
    setCurrentUser(user);
    navigate(redirectTarget, { replace: true });
  };

  return (
    <div className="liquid-page-bg min-h-[100dvh] w-full bg-[#F5F5F7] dark:bg-black text-black dark:text-white flex flex-col items-center justify-between px-6 py-6 sm:p-8 relative z-10 font-sans selection:bg-black/10 dark:selection:bg-white/20 overflow-x-hidden">
      {/* Top right install + theme toggle */}
      <div className="fixed top-4 right-4 sm:top-5 sm:right-5 z-20 flex items-center gap-2">
        <PWAInstallButton />
        <div className="liquid-glass-button rounded-full bg-white/90 dark:bg-[#141418]/90 border border-black/10 dark:border-white/15 shadow-sm">
          <ThemeToggle />
        </div>
      </div>

      {/* Top spacer to keep center group optically balanced above footer */}
      <div className="h-6 shrink-0" aria-hidden="true" />

      <main id="main-content" className="w-full max-w-[340px] flex flex-col items-center text-center my-auto py-8 z-10 relative">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
          className="w-full flex flex-col items-center text-center"
        >
          <svg
            viewBox="0 0 100 100"
            role="img"
            aria-label="Orea Meet"
            className="w-16 h-16 mb-4 text-black dark:text-white select-none shrink-0"
          >
            <defs>
              <mask id="orea-login-logo-cutout">
                <rect width="100" height="100" fill="white" />
                <circle cx="44" cy="46" r="5.5" fill="black" />
                <path d="M 30 67 C 30 55.5 58 55.5 58 67 Z" fill="black" />
              </mask>
            </defs>

            {/* Camera body with person silhouette cutout */}
            <rect
              x="24"
              y="34"
              width="40"
              height="32"
              rx="10.5"
              fill="currentColor"
              mask="url(#orea-login-logo-cutout)"
            />

            {/* Camera lens cone */}
            <path
              d="M 68.5 44.5 L 78.5 38.5 Q 81.5 37 81.5 40.5 L 81.5 59.5 Q 81.5 63 78.5 61.5 L 68.5 55.5 Q 67 54.5 67 50 Q 67 45.5 68.5 44.5 Z"
              fill="currentColor"
            />

            {/* Orbital swoosh arcs */}
            <path
              d="M 21.5 45 C 12 58, 19 76.5, 45 73.5 C 55 72, 62 68.5, 65.5 64.5 C 57.5 69, 46 70, 35 68 C 23 66, 17 55, 21.5 45 Z"
              fill="currentColor"
            />
            <path
              d="M 45 31.5 C 61 21, 77 25, 73 37.5 C 69.5 30, 61 28.5, 45 31.5 Z"
              fill="currentColor"
              opacity="0.82"
            />
          </svg>

          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-black dark:text-white mb-8">
            Orea Meet
          </h1>

          <AnimatePresence mode="wait">
            {authError && (
              <motion.div
                key="login-auth-error"
                initial={{ opacity: 0, y: -6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                role="alert"
                className="w-full mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-300 text-xs flex items-center gap-2 text-left"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-500 dark:text-red-400" />
                <span>{authError}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <AnimatePresence mode="wait">
            {!showGuestForm ? (
              <motion.div
                key="auth-buttons"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                className="w-full space-y-3.5"
              >
                <XaccountSignInButton
                  mode="signin"
                  onStart={() => setAuthError(null)}
                  onSuccess={handleGoogleSuccess}
                  onError={setAuthError}
                />

                <GoogleSignInButton
                  mode="signin"
                  onStart={() => setAuthError(null)}
                  onSuccess={handleGoogleSuccess}
                  onError={setAuthError}
                />

                <motion.button
                  type="button"
                  aria-label="Continue as Guest"
                  whileHover={{ scale: 1.015 }}
                  whileTap={{ scale: 0.975 }}
                  onClick={() => {
                    setAuthError(null);
                    setShowGuestForm(true);
                  }}
                  className="w-full h-12 rounded-xl bg-black/[0.05] dark:bg-white/[0.06] hover:bg-black/[0.09] dark:hover:bg-white/[0.11] border border-black/10 dark:border-white/12 text-black dark:text-white font-medium text-xs sm:text-sm transition-colors cursor-pointer flex items-center justify-center gap-2.5 touch-manipulation"
                >
                  <User className="w-4 h-4 text-black dark:text-white" />
                  <span>Continue as Guest</span>
                </motion.button>
              </motion.div>
            ) : (
              <motion.form
                key="guest-form"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={{ duration: 0.18 }}
                onSubmit={handleGuestSubmit}
                className="w-full space-y-3.5"
              >
                <div className="relative">
                  <User className="w-4 h-4 text-neutral-500 dark:text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    id="input-guest-login-name"
                    type="text"
                    aria-label="Enter your username"
                    value={guestUsername}
                    onChange={(e) => setGuestUsername(e.target.value)}
                    placeholder="Enter your username"
                    autoFocus
                    className="w-full h-12 bg-white dark:bg-[#141417] border border-black/12 dark:border-white/15 rounded-xl pl-10 pr-3 text-sm text-black dark:text-white placeholder-neutral-400 dark:placeholder-neutral-500 focus:outline-none focus:border-black/30 dark:focus:border-white/30 transition-colors touch-manipulation shadow-xs"
                  />
                </div>
                <div className="flex gap-2">
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.02 }}
                    whileTap={{ scale: 0.96 }}
                    onClick={() => {
                      setAuthError(null);
                      setShowGuestForm(false);
                    }}
                    className="px-4 h-12 rounded-xl bg-black/[0.05] dark:bg-white/[0.06] border border-black/10 dark:border-white/12 text-neutral-700 dark:text-neutral-200 hover:text-black dark:hover:text-white hover:bg-black/[0.09] dark:hover:bg-white/[0.11] text-xs font-medium transition-colors cursor-pointer touch-manipulation"
                  >
                    Back
                  </motion.button>
                  <motion.button
                    type="submit"
                    disabled={!guestUsername.trim() || isGuestLoading}
                    whileHover={{ scale: guestUsername.trim() ? 1.015 : 1 }}
                    whileTap={{ scale: guestUsername.trim() ? 0.975 : 1 }}
                    className="flex-1 h-12 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-xs sm:text-sm hover:opacity-90 disabled:opacity-40 transition-opacity shadow-xs cursor-pointer touch-manipulation"
                  >
                    {isGuestLoading ? 'Signing in...' : 'Done'}
                  </motion.button>
                </div>
              </motion.form>
            )}
          </AnimatePresence>
        </motion.div>
      </main>

      <Footer variant="compact" maxWidthClass="max-w-2xl" />
    </div>
  );
}
