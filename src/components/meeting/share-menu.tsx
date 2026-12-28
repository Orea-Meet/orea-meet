import { motion, AnimatePresence } from 'motion/react';
import { MonitorUp, Monitor, AppWindow, Globe, Camera, Volume2 } from 'lucide-react';

interface ShareContextMenuProps {
  isOpen: boolean;
  onClose: () => void;
  isSharing: boolean;
  onStartShare: (mode: 'screen' | 'window' | 'tab' | 'camera') => void;
  onStopShare: () => void;
  shareSystemAudio: boolean;
  onToggleShareSystemAudio: () => void;
}

export function ShareContextMenu({
  isOpen,
  onClose,
  isSharing,
  onStartShare,
  onStopShare,
  shareSystemAudio,
  onToggleShareSystemAudio
}: ShareContextMenuProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <div key="share-context-menu" className="fixed inset-0 z-40" onClick={onClose}>
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-20 left-4 sm:left-1/2 sm:-translate-x-24 w-80 sm:w-84 apple-glass bg-white/95 dark:bg-[#141416]/95 backdrop-blur-2xl border border-black/10 dark:border-white/15 rounded-3xl p-4 shadow-2xl text-black dark:text-white font-sans flex flex-col gap-3.5 z-50 select-none"
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-2 border-b border-black/10 dark:border-white/10">
            <div className="flex items-center gap-2">
              <MonitorUp className="w-4 h-4 text-black/70 dark:text-white/70" />
              <span className="text-sm font-semibold text-black dark:text-white">Share</span>
            </div>
            {isSharing && (
              <span className="text-[11px] text-emerald-600 dark:text-emerald-400 font-medium">
                Active
              </span>
            )}
          </div>

          {isSharing ? (
            <button
              type="button"
              onClick={() => {
                onStopShare();
                onClose();
              }}
              className="w-full py-2.5 rounded-2xl bg-red-500 hover:bg-red-600 text-white font-semibold text-xs transition-colors shadow-md cursor-pointer"
            >
              Stop sharing
            </button>
          ) : (
            <>
              <button
                type="button"
                role="switch"
                aria-checked={shareSystemAudio}
                onClick={onToggleShareSystemAudio}
                className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors text-xs cursor-pointer"
              >
                <div className="flex items-center gap-2 font-medium text-black dark:text-white">
                  <Volume2 className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                  <span>Share audio</span>
                </div>
                <div className={`w-8 h-4 rounded-full transition-colors relative shrink-0 ${shareSystemAudio ? 'bg-emerald-500' : 'bg-black/20 dark:bg-white/20'}`}>
                  <div className={`w-3 h-3 rounded-full bg-white absolute top-0.5 left-0.5 transition-transform ${shareSystemAudio ? 'translate-x-4' : 'translate-x-0'}`} />
                </div>
              </button>

              <div className="space-y-1 border-t border-black/10 dark:border-white/10 pt-2">
                {[
                  {
                    id: 'tab',
                    label: 'Browser tab',
                    description: 'Includes tab audio',
                    icon: <Globe className="w-4 h-4 text-black/70 dark:text-white/70" />
                  },
                  {
                    id: 'window',
                    label: 'Window',
                    description: 'One app window',
                    icon: <AppWindow className="w-4 h-4 text-black/70 dark:text-white/70" />
                  },
                  {
                    id: 'screen',
                    label: 'Entire screen',
                    description: 'Full desktop',
                    icon: <Monitor className="w-4 h-4 text-black/70 dark:text-white/70" />
                  },
                  {
                    id: 'camera',
                    label: 'Second camera',
                    description: 'Alternate feed',
                    icon: <Camera className="w-4 h-4 text-black/70 dark:text-white/70" />
                  }
                ].map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onStartShare(item.id as any);
                      onClose();
                    }}
                    className="w-full text-left p-2.5 rounded-xl hover:bg-black/[0.06] dark:hover:bg-white/[0.07] transition-all flex items-center gap-3 cursor-pointer group"
                  >
                    <div className="p-2 rounded-xl bg-black/5 dark:bg-white/5 group-hover:bg-black/10 dark:group-hover:bg-white/10 transition-colors shrink-0">
                      {item.icon}
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-black dark:text-white">
                        {item.label}
                      </div>
                      <div className="text-[11px] text-black/50 dark:text-white/45 leading-tight mt-0.5">
                        {item.description}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
