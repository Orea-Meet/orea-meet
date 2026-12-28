import { motion, AnimatePresence } from 'motion/react';
import { Lock, Settings, Users, HelpCircle, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Meeting } from '../../types';
import { ThemeToggle } from '../theme-toggle';
import { Logo } from '../Logo';
import { E2EEStatus } from '../../media/e2ee';

interface MeetingHeaderProps {
  showControls: boolean;
  activePanel: string | null;
  setActivePanel: (panel: any) => void;
  meeting: Meeting | null;
  duration: string;
  participantsCount?: number;
  raisedHandsCount?: number;
  showShortcutsModal?: boolean;
  onOpenShortcuts?: () => void;
  e2eeStatus?: E2EEStatus;
  e2eeError?: string | null;
  e2eePeerCount?: number;
  e2eeVerifiedPeerCount?: number;
  onOpenEncryptionSettings?: () => void;
}

export function MeetingHeader({
  showControls,
  activePanel,
  setActivePanel,
  meeting,
  duration,
  participantsCount = 1,
  raisedHandsCount = 0,
  showShortcutsModal = false,
  onOpenShortcuts,
  e2eeStatus,
  e2eeError,
  e2eePeerCount = 0,
  e2eeVerifiedPeerCount = 0,
  onOpenEncryptionSettings
}: MeetingHeaderProps) {
  return (
    <AnimatePresence>
      {(showControls || activePanel || showShortcutsModal) && (
        <motion.header
          initial={{ opacity: 0, y: -16 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -16 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="absolute top-0 left-0 right-0 px-3 pt-3 sm:px-5 sm:pt-4 z-20 flex justify-center pointer-events-none"
        >
          <div className="w-full max-w-5xl apple-glass bg-white/90 dark:bg-[#141418]/90 border border-black/10 dark:border-white/[0.10] px-3 sm:px-4 py-2 rounded-[20px] flex items-center justify-between gap-2 sm:gap-3 pointer-events-auto shadow-2xl">
            {/* Left: Compact Logo + Meeting Title + Optional Lock */}
            <div className="flex items-center gap-2.5 min-w-0">
              <Logo size="sm" showText={false} className="shrink-0" />
              <span className="font-semibold tracking-tight text-sm text-primary truncate">
                {meeting?.title || 'Live Meeting'}
              </span>
              {meeting?.settings?.access?.locked && (
                <span title="Meeting Locked" className="inline-flex shrink-0">
                  <Lock className="w-3.5 h-3.5 text-amber-500 dark:text-amber-400" />
                </span>
              )}
              {e2eeStatus === 'error' ? (
                <button
                  id="badge-e2ee-error"
                  type="button"
                  role="alert"
                  onClick={onOpenEncryptionSettings}
                  title={`Encryption issue: ${e2eeError || 'Media paused until reconnected.'}`}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-red-500/15 text-red-600 dark:text-red-400 border border-red-500/30 text-[11px] font-medium shrink-0 cursor-pointer whitespace-nowrap"
                >
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  <span className="hidden sm:inline">Encryption error</span>
                </button>
              ) : e2eeStatus === 'active' && e2eePeerCount > 0 ? (
                <button
                  id="badge-e2ee-verification"
                  type="button"
                  onClick={onOpenEncryptionSettings}
                  title={
                    e2eeVerifiedPeerCount >= e2eePeerCount
                      ? 'Encrypted and verified'
                      : 'Encrypted · Tap to compare safety codes'
                  }
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[11px] font-medium shrink-0 cursor-pointer transition-colors whitespace-nowrap ${
                    e2eeVerifiedPeerCount >= e2eePeerCount
                      ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
                      : 'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/30 hover:bg-amber-500/25'
                  }`}
                >
                  {e2eeVerifiedPeerCount >= e2eePeerCount ? (
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="hidden sm:inline">
                    {e2eeVerifiedPeerCount >= e2eePeerCount ? 'Encrypted' : 'Verify'}
                  </span>
                </button>
              ) : null}
            </div>

            {/* Right: Live Timer, Participant Pill & Desktop Controls */}
            <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
              <div className="flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" />
                <span className="text-secondary font-mono tabular-nums text-xs sm:text-sm shrink-0">
                  {duration}
                </span>
              </div>

              <button
                id="btn-active-participants-display"
                type="button"
                onClick={() => setActivePanel(activePanel === 'participants' ? null : 'participants')}
                className={`px-2.5 py-1 rounded-full flex items-center gap-1.5 transition-all cursor-pointer border text-xs font-mono font-medium touch-manipulation ${
                  activePanel === 'participants'
                    ? 'bg-black text-white dark:bg-white dark:text-black border-transparent shadow-sm'
                    : 'bg-black/[0.06] dark:bg-white/[0.10] hover:bg-black/10 dark:hover:bg-white/15 text-primary border-black/[0.06] dark:border-white/[0.10]'
                }`}
                title={`${participantsCount} Participant${participantsCount === 1 ? '' : 's'}${raisedHandsCount > 0 ? ` · ${raisedHandsCount} hand${raisedHandsCount === 1 ? '' : 's'} raised` : ''}`}
              >
                <Users className="w-3.5 h-3.5 shrink-0" />
                <span>{participantsCount}</span>
                {raisedHandsCount > 0 && (
                  <span className="ml-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                    ✋{raisedHandsCount}
                  </span>
                )}
              </button>

              <div className="hidden sm:flex items-center gap-1.5">
                <ThemeToggle />
                {onOpenShortcuts && (
                  <button
                    id="btn-meeting-shortcuts"
                    type="button"
                    onClick={onOpenShortcuts}
                    className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-all cursor-pointer border border-transparent ${
                      showShortcutsModal
                        ? 'bg-black text-white dark:bg-white dark:text-black shadow-md'
                        : 'bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-primary'
                    }`}
                    title="Shortcuts (?)"
                    aria-label="Shortcuts"
                  >
                    <HelpCircle className="w-4 h-4" />
                  </button>
                )}
                <button
                  id="btn-toggle-meeting-settings-sidebar"
                  type="button"
                  onClick={() => setActivePanel(activePanel === 'settings' ? null : 'settings')}
                  className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center transition-all cursor-pointer border border-transparent ${
                    activePanel === 'settings'
                      ? 'bg-black text-white dark:bg-white dark:text-black shadow-md'
                      : 'bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-primary'
                  }`}
                  title="Settings"
                  aria-label="Settings"
                >
                  <Settings className="w-4 h-4" />
                </button>
              </div>
            </div>
          </div>
        </motion.header>
      )}
    </AnimatePresence>
  );
}
