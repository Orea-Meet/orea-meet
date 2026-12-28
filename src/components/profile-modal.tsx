import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useNavigate } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import {
  X,
  LogOut,
  AlertCircle,
  Check,
  Monitor,
  Smartphone,
  Tablet,
  Globe,
  RefreshCw,
  Trash2,
  Sun,
  Moon
} from 'lucide-react';
import { api, getStoredUser } from '../lib/api';
import { UserProfile, UserSessionInfo } from '../types';
import { Avatar } from './Avatar';
import { useThemeState, type Theme } from '../utils/theme';

interface ProfileModalProps {
  isOpen: boolean;
  onClose: () => void;
  onUpdated: (profile: UserProfile) => void;
  onSignOut?: () => void;
}

type ProfileTab = 'profile' | 'sessions';

function formatRelativeTime(iso?: string | null): string {
  if (!iso) return 'Just now';
  const ts = new Date(iso).getTime();
  if (Number.isNaN(ts)) return '—';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'Active now';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHours = Math.floor(diffMin / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 30) return `${diffDays}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function DeviceIcon({ type }: { type: UserSessionInfo['deviceType'] }) {
  if (type === 'mobile') return <Smartphone className="w-4 h-4" />;
  if (type === 'tablet') return <Tablet className="w-4 h-4" />;
  if (type === 'desktop') return <Monitor className="w-4 h-4" />;
  return <Globe className="w-4 h-4" />;
}

export function ProfileModal({ isOpen, onClose, onUpdated, onSignOut }: ProfileModalProps) {
  const navigate = useNavigate();
  const [theme, , setTheme] = useThemeState();
  const [profile, setProfile] = useState<UserProfile | null>(() => getStoredUser());
  const [name, setName] = useState(() => getStoredUser()?.name || localStorage.getItem('orea_user_name') || '');
  const [activeTab, setActiveTab] = useState<ProfileTab>('profile');
  const [isSaving, setIsSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [copiedIdentity, setCopiedIdentity] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [sessions, setSessions] = useState<UserSessionInfo[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);
  const [revokingAll, setRevokingAll] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [isDeleting, setIsDeleting] = useState(false);

  const savedNoticeTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const isSignedIn = Boolean(profile && !profile.isGuest);

  const loadSessions = useCallback(async () => {
    setLoadingSessions(true);
    setError(null);
    try {
      const list = await api.getUserSessions();
      setSessions(Array.isArray(list) ? list : []);
    } catch (err: any) {
      setError(err?.message || 'Failed to load sessions');
    } finally {
      setLoadingSessions(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    setError(null);
    setSavedNotice(false);
    setCopiedIdentity(false);
    setConfirmingDelete(false);
    setIsDeleting(false);
    setActiveTab('profile');

    api.getUser()
      .then((res) => {
        if (cancelled) return;
        if (res) {
          setProfile(res);
          if (res.name) setName(res.name);
          if (!res.isGuest) {
            void loadSessions();
          } else {
            setSessions([]);
          }
        }
      })
      .catch(() => {
        if (cancelled) return;
        const cached = getStoredUser();
        if (cached) {
          setProfile(cached);
          if (cached.name) setName(cached.name);
        }
      });

    return () => {
      cancelled = true;
      if (savedNoticeTimerRef.current !== null) {
        clearTimeout(savedNoticeTimerRef.current);
        savedNoticeTimerRef.current = null;
      }
      if (copiedTimerRef.current !== null) {
        clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, [isOpen, loadSessions]);

  const trimmedName = name.trim();
  const hasNameChanged = Boolean(trimmedName && trimmedName !== (profile?.name || '').trim());
  const otherSessionsCount = sessions.filter((s) => !s.isCurrent).length;
  const avatarSrc = profile?.avatar || profile?.avatar_url;
  const emailValue = isSignedIn ? (profile?.email || '').trim() : '';

  const handleCopyEmail = async () => {
    if (!emailValue || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(emailValue);
      setCopiedIdentity(true);
      if (copiedTimerRef.current !== null) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => {
        copiedTimerRef.current = null;
        setCopiedIdentity(false);
      }, 1600);
    } catch {
      // Clipboard blocked in restricted context
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trimmedName || !hasNameChanged || isSaving) return;
    setIsSaving(true);
    setError(null);
    setSavedNotice(false);
    try {
      const updated = await api.updateUser({ name: trimmedName });
      localStorage.setItem('orea_user_name', updated.name);
      setProfile(updated);
      setName(updated.name);
      onUpdated(updated);
      setSavedNotice(true);
      if (savedNoticeTimerRef.current !== null) {
        clearTimeout(savedNoticeTimerRef.current);
      }
      savedNoticeTimerRef.current = window.setTimeout(() => {
        savedNoticeTimerRef.current = null;
        setSavedNotice(false);
      }, 2000);
    } catch (err: any) {
      setError(err?.message || 'Failed to update name');
    } finally {
      setIsSaving(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    setBusySessionId(sessionId);
    setError(null);
    try {
      await api.revokeUserSession(sessionId);
      setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch (err: any) {
      setError(err?.message || 'Failed to revoke session');
    } finally {
      setBusySessionId(null);
    }
  };

  const handleRevokeOtherSessions = async () => {
    if (revokingAll || otherSessionsCount === 0) return;
    setRevokingAll(true);
    setError(null);
    try {
      await api.revokeOtherUserSessions();
      setSessions((prev) => prev.filter((s) => s.isCurrent));
    } catch (err: any) {
      setError(err?.message || 'Failed to sign out other devices');
    } finally {
      setRevokingAll(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await api.logout();
    } catch (err) {
      console.error(err);
    }
    if (onSignOut) onSignOut();
    onClose();
    navigate('/login', { replace: true });
  };

  const handleDeleteAccount = async () => {
    if (isDeleting) return;
    setIsDeleting(true);
    setError(null);
    try {
      await api.deleteAccount();
      setConfirmingDelete(false);
      if (onSignOut) onSignOut();
      onClose();
      navigate('/login', { replace: true });
    } catch (err: any) {
      setError(err?.message || 'Failed to delete account');
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          key="user-profile-modal"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 overflow-y-auto pointer-events-auto"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/55"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="profile-modal-title"
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-[360px] bg-white/[0.98] dark:bg-[#121215]/[0.98] text-black dark:text-white border border-black/[0.08] dark:border-white/[0.1] rounded-xl p-5 shadow-2xl z-10 font-sans my-auto"
          >
            {/* Header */}
            <div className="flex items-center justify-between mb-4">
              <h2
                id="profile-modal-title"
                className="text-base font-semibold tracking-tight text-black dark:text-white"
              >
                Profile
              </h2>
              <button
                id="btn-close-profile-modal"
                type="button"
                onClick={onClose}
                className="w-7 h-7 rounded-md bg-black/[0.05] dark:bg-white/[0.08] hover:bg-black/10 dark:hover:bg-white/15 flex items-center justify-center transition-colors text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white shrink-0 cursor-pointer"
                aria-label="Close"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Account / Sessions switch (signed-in users) */}
            {isSignedIn && (
              <div
                role="tablist"
                aria-label="Profile sections"
                className="grid grid-cols-2 gap-1 p-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.06] mb-4"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === 'profile'}
                  onClick={() => {
                    setError(null);
                    setActiveTab('profile');
                  }}
                  className={`py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer whitespace-nowrap ${
                    activeTab === 'profile'
                      ? 'bg-white dark:bg-[#1c1c21] text-black dark:text-white shadow-xs'
                      : 'text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white'
                  }`}
                >
                  Account
                </button>
                <button
                  type="button"
                  role="tab"
                  id="tab-profile-sessions"
                  aria-selected={activeTab === 'sessions'}
                  onClick={() => {
                    setError(null);
                    setActiveTab('sessions');
                    void loadSessions();
                  }}
                  className={`py-1.5 rounded-md text-xs font-medium transition-all cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap ${
                    activeTab === 'sessions'
                      ? 'bg-white dark:bg-[#1c1c21] text-black dark:text-white shadow-xs'
                      : 'text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white'
                  }`}
                >
                  <span>Sessions</span>
                  {sessions.length > 0 && (
                    <span className="font-mono tabular-nums text-[11px] opacity-60">
                      {sessions.length}
                    </span>
                  )}
                </button>
              </div>
            )}

            {error && (
              <div className="mb-4 px-3 py-2 rounded-lg bg-red-500/10 text-red-600 dark:text-red-400 text-xs flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            {/* TAB 1: ACCOUNT */}
            {activeTab === 'profile' && (
              <div className="space-y-4">
                {/* Identity row (unboxed, no @handle, no Guest/temp text) */}
                <div className="flex items-center gap-3">
                  <Avatar
                    name={name || profile?.name || 'User'}
                    src={avatarSrc}
                    size="lg"
                    shape="square"
                    className="shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold text-[15px] leading-snug text-black dark:text-white truncate">
                      {name || profile?.name || 'User'}
                    </h3>
                    {emailValue && (
                      <button
                        type="button"
                        onClick={() => void handleCopyEmail()}
                        title="Click to copy"
                        className="mt-0.5 flex items-center gap-1.5 text-xs text-black/50 dark:text-white/50 hover:text-black/75 dark:hover:text-white/75 transition-colors max-w-full cursor-pointer"
                      >
                        <span className="truncate">
                          {copiedIdentity ? 'Copied' : emailValue}
                        </span>
                        {copiedIdentity && <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />}
                      </button>
                    )}
                  </div>
                </div>

                {/* Name input + inline Save */}
                <form onSubmit={handleSave} className="flex items-center gap-2">
                  <input
                    id="input-profile-name"
                    type="text"
                    aria-label="Display name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Display name"
                    maxLength={60}
                    className="flex-1 min-w-0 h-9 bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.08] dark:border-white/[0.1] rounded-lg px-3 text-black dark:text-white placeholder:text-black/35 dark:placeholder:text-white/35 focus:outline-none focus:border-black/30 dark:focus:border-white/30 text-sm transition-colors"
                    required
                  />
                  <button
                    type="submit"
                    id="btn-save-profile"
                    disabled={isSaving || !hasNameChanged}
                    className={`h-9 px-3.5 rounded-lg text-xs font-semibold transition-all shrink-0 whitespace-nowrap flex items-center justify-center gap-1.5 ${
                      savedNotice
                        ? 'bg-emerald-600 text-white'
                        : 'bg-black text-white dark:bg-white dark:text-black hover:opacity-90 disabled:opacity-30 cursor-pointer disabled:cursor-default active:scale-[0.98]'
                    }`}
                  >
                    {savedNotice ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Saved</span>
                      </>
                    ) : isSaving ? (
                      'Saving'
                    ) : (
                      'Save'
                    )}
                  </button>
                </form>

                {/* Theme row */}
                <div className="flex items-center justify-between gap-3 pt-0.5">
                  <span className="text-xs font-medium text-black/65 dark:text-white/65">
                    Theme
                  </span>
                  <div
                    role="group"
                    aria-label="Theme"
                    className="grid grid-cols-2 gap-0.5 p-0.5 rounded-lg bg-black/[0.05] dark:bg-white/[0.07]"
                  >
                    {(
                      [
                        { id: 'light' as Theme, label: 'White', icon: Sun },
                        { id: 'dark' as Theme, label: 'Black', icon: Moon },
                      ] as const
                    ).map((item) => {
                      const Icon = item.icon;
                      const active = theme === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          id={`btn-theme-option-${item.id}`}
                          aria-pressed={active}
                          onClick={(e) => setTheme(item.id, e)}
                          className={`h-7 px-2.5 rounded-md text-xs font-medium flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
                            active
                              ? 'bg-white dark:bg-white/15 text-black dark:text-white shadow-xs'
                              : 'text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white'
                          }`}
                        >
                          <Icon className="w-3.5 h-3.5 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Inline delete confirmation */}
                {confirmingDelete && (
                  <div className="p-3 rounded-lg bg-red-500/[0.08] border border-red-500/20 space-y-2.5">
                    <p className="text-xs text-red-700 dark:text-red-300 leading-snug">
                      Removes live data &amp; newsletter records immediately. Backups may take longer.
                    </p>
                    <div className="flex gap-2">
                      <button
                        type="button"
                        id="btn-delete-account-cancel"
                        disabled={isDeleting}
                        onClick={() => setConfirmingDelete(false)}
                        className="flex-1 h-8 rounded-md bg-white/80 dark:bg-white/10 text-black/80 dark:text-white/80 text-xs font-medium hover:bg-white dark:hover:bg-white/15 transition-colors cursor-pointer disabled:opacity-50"
                      >
                        Cancel
                      </button>
                      <button
                        type="button"
                        id="btn-delete-account-confirm"
                        disabled={isDeleting}
                        onClick={() => void handleDeleteAccount()}
                        className="flex-1 h-8 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors cursor-pointer disabled:opacity-55"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{isDeleting ? 'Deleting...' : 'Delete'}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: SESSIONS (signed-in users) */}
            {activeTab === 'sessions' && isSignedIn && (
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs text-black/55 dark:text-white/55">
                    Active devices
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadSessions()}
                    disabled={loadingSessions}
                    aria-label="Refresh sessions"
                    className="w-7 h-7 rounded-md bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12] flex items-center justify-center text-black/60 dark:text-white/60 cursor-pointer transition-colors"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingSessions ? 'animate-spin' : ''}`} />
                  </button>
                </div>

                <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07] max-h-56 overflow-y-auto -mx-1 px-1">
                  {loadingSessions && sessions.length === 0 ? (
                    <div className="py-6 text-center text-xs text-black/45 dark:text-white/45">
                      Loading...
                    </div>
                  ) : sessions.length === 0 ? (
                    <div className="py-6 text-center text-xs text-black/45 dark:text-white/45">
                      No active devices
                    </div>
                  ) : (
                    sessions.map((s) => (
                      <div
                        key={s.id}
                        className="py-2.5 flex items-center justify-between gap-3"
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <div className="w-8 h-8 rounded-md bg-black/[0.05] dark:bg-white/[0.07] flex items-center justify-center text-black/65 dark:text-white/65 shrink-0">
                            <DeviceIcon type={s.deviceType} />
                          </div>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="text-xs font-medium text-black dark:text-white truncate">
                                {s.deviceLabel}
                              </span>
                              {s.isCurrent && (
                                <span className="text-[11px] text-emerald-600 dark:text-emerald-400 shrink-0">
                                  · This device
                                </span>
                              )}
                            </div>
                            <div className="text-[11px] text-black/45 dark:text-white/45 flex items-center gap-1.5 truncate">
                              <span>{formatRelativeTime(s.lastSeenAt)}</span>
                              {s.ipAddress && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums truncate">{s.ipAddress}</span>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {!s.isCurrent && (
                          <button
                            type="button"
                            disabled={busySessionId === s.id}
                            onClick={() => void handleRevokeSession(s.id)}
                            className="h-7 px-2 rounded-md text-[11px] font-medium text-black/60 dark:text-white/60 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 transition-colors cursor-pointer shrink-0 disabled:opacity-45"
                          >
                            {busySessionId === s.id ? '...' : 'Revoke'}
                          </button>
                        )}
                      </div>
                    ))
                  )}
                </div>

                {otherSessionsCount > 0 && (
                  <button
                    type="button"
                    id="btn-revoke-other-sessions"
                    disabled={revokingAll}
                    onClick={() => void handleRevokeOtherSessions()}
                    className="w-full h-8 rounded-md bg-black/[0.04] dark:bg-white/[0.06] hover:bg-red-500/10 text-xs font-medium text-black/75 dark:text-white/75 hover:text-red-600 dark:hover:text-red-400 transition-colors cursor-pointer disabled:opacity-45"
                  >
                    {revokingAll
                      ? 'Signing out...'
                      : `Sign out ${otherSessionsCount} other ${otherSessionsCount === 1 ? 'device' : 'devices'}`}
                  </button>
                )}
              </div>
            )}

            {/* Footer actions */}
            <div className="mt-4 pt-3 border-t border-black/[0.07] dark:border-white/[0.08] flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  id="btn-delete-account-open"
                  onClick={() => {
                    setError(null);
                    setActiveTab('profile');
                    setConfirmingDelete((prev) => !prev);
                  }}
                  className="text-black/45 dark:text-white/45 hover:text-red-600 dark:hover:text-red-400 flex items-center gap-1.5 h-8 px-2 rounded-md hover:bg-red-500/[0.08] transition-colors cursor-pointer whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Delete</span>
                </button>
              </div>

              <button
                type="button"
                id="btn-sign-out"
                onClick={handleSignOut}
                className="text-red-600 dark:text-red-400 hover:bg-red-500/10 flex items-center gap-1.5 h-8 px-2 rounded-md font-medium transition-colors cursor-pointer whitespace-nowrap"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Sign out</span>
              </button>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
