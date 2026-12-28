import { motion, AnimatePresence } from 'motion/react';
import { Copy, Settings, Sun, Moon, Layers, Headphones, Keyboard } from 'lucide-react';
import { useThemeState } from '../../utils/theme';

interface MoreContextMenuProps {
  isOpen: boolean;
  onClose: () => void;
  onCopyLink: () => void;
  onOpenActivities?: () => void;
  onOpenSettings?: () => void;
  onOpenShortcuts?: () => void;
  onSendReaction?: (emoji: string) => void;
  audioOnlyMode?: boolean;
  onToggleAudioOnly?: () => void;
}

export function MoreContextMenu({
  isOpen,
  onClose,
  onCopyLink,
  onOpenActivities,
  onOpenSettings,
  onOpenShortcuts,
  onSendReaction,
  audioOnlyMode = false,
  onToggleAudioOnly
}: MoreContextMenuProps) {
  const [theme, toggleTheme] = useThemeState();

  return (
    <AnimatePresence>
      {isOpen && (
        <div key="more-context-menu" className="fixed inset-0 z-40" onClick={onClose}>
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="fixed bottom-20 right-3 sm:right-auto sm:left-1/2 sm:translate-x-24 w-64 apple-glass bg-white/95 dark:bg-[#16161a]/95 rounded-[20px] p-2 flex flex-col gap-1 z-50 select-none text-black dark:text-white font-sans shadow-2xl"
        >
          {onSendReaction && (
            <>
              <div className="flex items-center justify-between px-1 py-1 sm:hidden">
                {['👍', '❤️', '👏', '🎉', '🔥', '💡'].map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    onClick={() => {
                      onSendReaction(emoji);
                      onClose();
                    }}
                    className="w-9 h-9 rounded-xl hover:bg-black/10 dark:hover:bg-white/15 active:scale-110 flex items-center justify-center text-lg transition-transform cursor-pointer touch-manipulation"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
              <div className="h-px bg-black/10 dark:bg-white/10 my-0.5 mx-1 sm:hidden" />
            </>
          )}

          {onOpenActivities && (
            <button
              type="button"
              id="btn-more-menu-activities"
              onClick={() => {
                onOpenActivities();
                onClose();
              }}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-xs font-medium text-black/80 dark:text-white/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-black dark:hover:text-white transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Layers className="w-4 h-4 text-black/60 dark:text-white/60" />
                <span>Activities</span>
              </div>
            </button>
          )}

          {onOpenSettings && (
            <>
              <button
                type="button"
                id="btn-more-menu-settings"
                onClick={() => {
                  onOpenSettings();
                  onClose();
                }}
                className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-xs font-medium text-black/80 dark:text-white/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-black dark:hover:text-white transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-2.5">
                  <Settings className="w-4 h-4 text-black/60 dark:text-white/60" />
                  <span>Settings</span>
                </div>
              </button>

              <div className="h-px bg-black/10 dark:bg-white/10 my-0.5 mx-1" />
            </>
          )}

          {onOpenShortcuts && (
            <button
              type="button"
              id="btn-more-menu-shortcuts"
              onClick={() => {
                onOpenShortcuts();
                onClose();
              }}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-xs font-medium text-black/80 dark:text-white/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-black dark:hover:text-white transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Keyboard className="w-4 h-4 text-black/60 dark:text-white/60" />
                <span>Shortcuts</span>
              </div>
              <kbd className="px-1.5 py-0.5 rounded-md bg-black/5 dark:bg-white/10 text-[10px] font-mono text-black/55 dark:text-white/55">
                ?
              </kbd>
            </button>
          )}

          {onToggleAudioOnly && (
            <button
              type="button"
              id="btn-more-menu-audio-only"
              onClick={() => {
                onToggleAudioOnly();
                onClose();
              }}
              className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-xs font-medium text-black/80 dark:text-white/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-black dark:hover:text-white transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2.5">
                <Headphones className={`w-4 h-4 ${audioOnlyMode ? 'text-emerald-500' : 'text-black/60 dark:text-white/60'}`} />
                <span>Audio only</span>
              </div>
              <span className={`text-[10px] font-semibold ${audioOnlyMode ? 'text-emerald-600 dark:text-emerald-400' : 'text-black/40 dark:text-white/40'}`}>
                {audioOnlyMode ? 'On' : 'Off'}
              </span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              onCopyLink();
              onClose();
            }}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-xs font-medium text-black/80 dark:text-white/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-black dark:hover:text-white transition-colors cursor-pointer"
          >
            <div className="flex items-center gap-2.5">
              <Copy className="w-4 h-4 text-black/60 dark:text-white/60" />
              <span>Copy link</span>
            </div>
          </button>

          <button
            type="button"
            onClick={(e) => {
              toggleTheme(e);
              onClose();
            }}
            className="w-full flex items-center justify-between px-3 py-2.5 rounded-2xl text-xs font-medium text-black/80 dark:text-white/80 hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-black dark:hover:text-white transition-colors cursor-pointer sm:hidden"
          >
            <div className="flex items-center gap-2.5">
              {theme === 'dark' ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-blue-500" />
              )}
              <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
            </div>
          </button>
        </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
