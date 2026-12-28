import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/theme-toggle';
import { ProfileModal } from '../components/profile-modal';
import { Avatar } from '../components/Avatar';
import { Footer } from '../components/footer';
import { PWAInstallButton } from '../components/install-button';
import { api, getStoredToken, getStoredUser, clearStoredAuth } from '../lib/api';
import { UserProfile } from '../types';
import {
  Plus, User, AlertCircle, X, ArrowRight, History, Lightbulb
} from 'lucide-react';

export function Home() {
  const navigate = useNavigate();
  const [user, setUser] = useState<UserProfile | null>(() => getStoredUser());
  const [isAuthenticated, setIsAuthenticated] = useState<boolean>(() => Boolean(getStoredToken() && getStoredUser()));

  // Home controls
  const [showProfileModal, setShowProfileModal] = useState(false);
  const [isCreatingInstant, setIsCreatingInstant] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const token = getStoredToken();
    const storedUser = getStoredUser();
    if (!token) {
      if (storedUser) clearStoredAuth();
      setUser(null);
      setIsAuthenticated(false);
      navigate('/login', { replace: true });
      return;
    }

    api.getMe()
      .then((profile) => {
        if (cancelled) return;
        if (profile) {
          setUser(profile);
          setIsAuthenticated(true);
        } else {
          clearStoredAuth();
          setUser(null);
          setIsAuthenticated(false);
          navigate('/login', { replace: true });
        }
      })
      .catch((err: any) => {
        if (cancelled) return;
        if (err?.status === 401 || !getStoredToken() || !storedUser) {
          clearStoredAuth();
          setUser(null);
          setIsAuthenticated(false);
          navigate('/login', { replace: true });
        } else {
          setUser(storedUser);
          setIsAuthenticated(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [navigate]);

  const handleSignOut = async () => {
    try {
      await api.logout();
    } catch {}
    setUser(null);
    setIsAuthenticated(false);
    setShowProfileModal(false);
    navigate('/login', { replace: true });
  };

  const handleStartInstantMeeting = async () => {
    if (isCreatingInstant) return;
    setIsCreatingInstant(true);
    setActionError(null);
    try {
      if (!getStoredToken()) {
        const authRes = await api.guestAuth('Host');
        setUser(authRes.user);
        setIsAuthenticated(true);
      }
      const meeting = await api.createMeeting({ title: 'New Meeting' });
      navigate(`/join/${meeting.id}`);
    } catch (err: any) {
      console.error('Failed to create instant meeting:', err);
      setActionError(err?.message || 'Failed to start meeting. Please try again.');
    } finally {
      setIsCreatingInstant(false);
    }
  };

  if (!getStoredToken()) {
    return null;
  }

  return (
    <div className="min-h-screen w-full text-black dark:text-white flex flex-col justify-between font-sans selection:bg-black/10 dark:selection:bg-white/20 relative z-10 overflow-hidden pointer-events-none">
      {/* Top Header */}
      <header className="w-full max-w-4xl mx-auto px-5 sm:px-8 py-5 flex items-center justify-between z-10 relative pointer-events-none">
        <div className="pointer-events-auto">
          <Logo size="sm" />
        </div>

        {/* Header Controls: Install App, Changelog, Ideas, ThemeToggle & Profile / Sign In */}
        <div className="flex items-center gap-2 sm:gap-2.5 pointer-events-auto">
          <PWAInstallButton />
          <motion.button
            id="btn-header-changelog"
            type="button"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => navigate('/changelog')}
            className="liquid-glass-button w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/90 dark:bg-[#141418]/90 hover:bg-white dark:hover:bg-[#1d1d23] flex items-center justify-center transition-colors text-black dark:text-white cursor-pointer border border-black/10 dark:border-white/15 shadow-sm select-none shrink-0"
            title="Changelog"
            aria-label="Changelog"
          >
            <History className="w-4 h-4 shrink-0" />
          </motion.button>

          <motion.button
            id="btn-header-ideas"
            type="button"
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => navigate('/ideas')}
            className="liquid-glass-button w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-white/90 dark:bg-[#141418]/90 hover:bg-white dark:hover:bg-[#1d1d23] flex items-center justify-center transition-colors text-black dark:text-white cursor-pointer border border-black/10 dark:border-white/15 shadow-sm select-none shrink-0"
            title="Ideas"
            aria-label="Ideas"
          >
            <Lightbulb className="w-4 h-4 shrink-0" />
          </motion.button>

          <div className="liquid-glass-button rounded-full bg-white/90 dark:bg-[#141418]/90 border border-black/10 dark:border-white/15 shadow-sm">
            <ThemeToggle />
          </div>

          {isAuthenticated && user ? (
            <button
              type="button"
              id="btn-user-profile-toggle"
              onClick={() => setShowProfileModal(true)}
              className="liquid-glass-button flex items-center gap-2 pl-1 pr-2.5 py-1 rounded-xl bg-white/92 dark:bg-[#141418]/92 hover:bg-white dark:hover:bg-[#1d1d23] border border-black/10 dark:border-white/15 transition-all cursor-pointer shadow-sm text-black dark:text-white"
            >
              <Avatar
                name={user.name || 'Account'}
                src={user.avatar || user.avatar_url}
                size="sm"
                className="!w-6 !h-6 !rounded-lg !text-[11px] font-bold shrink-0"
              />
              <span className="text-[11px] font-medium text-black/80 dark:text-white/85 truncate max-w-28 hidden sm:inline">
                {user.name || 'Account'}
              </span>
            </button>
          ) : (
            <button
              type="button"
              id="btn-open-sign-in"
              onClick={() => navigate('/login')}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/92 dark:bg-[#141418]/92 hover:bg-white dark:hover:bg-[#1d1d23] border border-black/10 dark:border-white/15 text-black/80 dark:text-white/85 hover:text-black dark:hover:text-white text-[11px] font-medium transition-all cursor-pointer shadow-sm"
            >
              <User className="w-3 h-3 text-black/60 dark:text-white/60" />
              <span>Sign In</span>
            </button>
          )}
        </div>
      </header>

      {/* Hero Content: Dual cards */}
      <main className="w-full max-w-[760px] mx-auto px-5 py-6 flex-1 flex flex-col justify-center items-center z-10 relative pointer-events-none">
        {actionError && (
          <div className="w-full mb-4 p-3 rounded-2xl bg-red-500/15 border border-red-500/25 text-red-800 dark:text-red-200 text-xs flex items-center justify-between gap-2 pointer-events-auto">
            <div className="flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 text-red-500 dark:text-red-400" />
              <span>{actionError}</span>
            </div>
            <button
              type="button"
              onClick={() => setActionError(null)}
              className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors cursor-pointer"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 350, damping: 28 }}
          className="w-full grid grid-cols-1 sm:grid-cols-2 gap-4 items-stretch pointer-events-auto"
        >
          {/* Card 1: New Meeting */}
          <motion.div
            whileHover={{ scale: 1.015, y: -2 }}
            whileTap={{ scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            onClick={handleStartInstantMeeting}
            className="liquid-surface liquid-surface-hover p-6 rounded-[24px] bg-white/95 dark:bg-[#101013]/92 border border-black/10 dark:border-white/[0.08] text-neutral-900 dark:text-white transition-[background-color,border-color,box-shadow] text-left shadow-lg hover:shadow-2xl cursor-pointer group flex items-center justify-between select-none"
          >
            <div className="pr-3 min-w-0">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-black dark:text-white">
                {isCreatingInstant ? 'Creating...' : 'New Meeting'}
              </h2>
            </div>

            <motion.button
              id="btn-new-meeting-plus"
              type="button"
              disabled={isCreatingInstant}
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              onClick={(e) => {
                e.stopPropagation();
                handleStartInstantMeeting();
              }}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-[14px] bg-black text-white dark:bg-white dark:text-black flex items-center justify-center shrink-0 shadow-sm cursor-pointer"
              title="Start New Meeting"
            >
              <Plus className="w-5 h-5 stroke-[2.2]" />
            </motion.button>
          </motion.div>

          {/* Card 2: Join Meeting */}
          <motion.div
            whileHover={{ scale: 1.015, y: -2 }}
            whileTap={{ scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            onClick={() => navigate('/join')}
            className="liquid-surface liquid-surface-hover p-6 rounded-[24px] bg-white/95 dark:bg-[#101013]/92 border border-black/10 dark:border-white/[0.08] text-black dark:text-white transition-[background-color,border-color,box-shadow] text-left shadow-lg hover:shadow-2xl cursor-pointer group flex items-center justify-between select-none"
          >
            <div className="pr-3 min-w-0">
              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-black dark:text-white">
                Join Meeting
              </h2>
            </div>

            <motion.button
              id="btn-home-join-card"
              type="button"
              whileHover={{ scale: 1.08 }}
              whileTap={{ scale: 0.92 }}
              onClick={(e) => {
                e.stopPropagation();
                navigate('/join');
              }}
              className="w-11 h-11 sm:w-12 sm:h-12 rounded-[14px] bg-black/10 dark:bg-white/10 hover:bg-black/20 dark:hover:bg-white/20 text-black dark:text-white flex items-center justify-center shrink-0 shadow-sm transition-colors cursor-pointer"
              title="Join Meeting"
            >
              <ArrowRight className="w-5 h-5 stroke-[2.2]" />
            </motion.button>
          </motion.div>
        </motion.div>
      </main>

      <Footer variant="compact" overlay maxWidthClass="max-w-4xl" />

      {/* User Profile Modal */}
      <ProfileModal
        isOpen={showProfileModal}
        onClose={() => setShowProfileModal(false)}
        onUpdated={setUser}
        onSignOut={handleSignOut}
      />
    </div>
  );
}
