import { AnimatePresence, motion } from 'motion/react';
import { Keyboard, X } from 'lucide-react';

interface ShortcutItem {
  keys: string[];
  label: string;
  note?: string;
}

interface ShortcutGroup {
  title: string;
  items: ShortcutItem[];
}

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    title: 'Audio & video',
    items: [
      { keys: ['Space'], label: 'Push-to-Talk', note: 'Hold while muted' },
      { keys: ['M'], label: 'Toggle microphone' },
      { keys: ['V'], label: 'Toggle camera' }
    ]
  },
  {
    title: 'Call',
    items: [
      { keys: ['H'], label: 'Raise or lower hand' },
      { keys: ['S'], label: 'Share screen' }
    ]
  },
  {
    title: 'Panels',
    items: [
      { keys: ['C'], label: 'Chat' },
      { keys: ['P'], label: 'People' },
      { keys: ['?'], label: 'Shortcuts' },
      { keys: ['Esc'], label: 'Close' }
    ]
  }
];

interface KeyboardShortcutsModalProps {
  isOpen: boolean;
  onClose: () => void;
}

export function KeyboardShortcutsModal({ isOpen, onClose }: KeyboardShortcutsModalProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="shortcuts-modal-title"
        >
          <div className="absolute inset-0" onClick={onClose} />
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 10 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative w-full max-w-md apple-glass bg-white/95 dark:bg-[#141418]/95 border border-black/10 dark:border-white/10 rounded-3xl p-5 sm:p-6 shadow-2xl z-10 text-black dark:text-white font-sans max-h-[85vh] overflow-y-auto"
          >
            <div className="flex items-center justify-between pb-3.5 border-b border-black/10 dark:border-white/10">
              <div className="flex items-center gap-2.5">
                <Keyboard className="w-4 h-4 text-black/70 dark:text-white/70 shrink-0" />
                <h2 id="shortcuts-modal-title" className="text-sm font-semibold text-black dark:text-white">
                  Shortcuts
                </h2>
              </div>
              <button
                id="btn-close-shortcuts-modal"
                type="button"
                onClick={onClose}
                aria-label="Close keyboard shortcuts"
                className="w-9 h-9 rounded-full bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center text-black/65 dark:text-white/65 hover:text-black dark:hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-black dark:focus-visible:ring-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-4 pt-4">
              {SHORTCUT_GROUPS.map((group) => (
                <section key={group.title} className="space-y-1.5">
                  <h3 className="text-xs font-medium text-black/50 dark:text-white/45">
                    {group.title}
                  </h3>
                  <div className="divide-y divide-black/[0.06] dark:divide-white/[0.07] rounded-2xl bg-black/[0.03] dark:bg-white/[0.04]">
                    {group.items.map((item) => (
                      <div
                        key={item.label}
                        className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-medium text-black dark:text-white">
                            {item.label}
                          </div>
                          {item.note && (
                            <div className="text-[11px] text-black/50 dark:text-white/45">
                              {item.note}
                            </div>
                          )}
                        </div>
                        <div className="flex items-center gap-1 shrink-0">
                          {item.keys.map((key) => (
                            <kbd
                              key={key}
                              className="min-w-[28px] px-2 py-1 text-center rounded-lg bg-white dark:bg-[#1e1e24] border border-black/15 dark:border-white/15 shadow-xs font-mono text-[11px] font-semibold text-black dark:text-white tabular-nums"
                            >
                              {key}
                            </kbd>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              ))}
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
