import { motion, AnimatePresence } from 'motion/react';
import { Check, Mic, ShieldCheck, Waves } from 'lucide-react';

interface AudioContextMenuProps {
  isOpen: boolean;
  onClose: () => void;
  devices: MediaDeviceInfo[];
  selectedDeviceId: string;
  onSelectDevice: (deviceId: string) => void;
  voiceIsolation: boolean;
  onToggleVoiceIsolation: () => void;
  echoCancellation: boolean;
  onToggleEchoCancellation: () => void;
  noiseSuppression: 'high' | 'medium' | 'low' | 'off';
  onChangeNoiseSuppression: (level: 'high' | 'medium' | 'low' | 'off') => void;
  audioLevel: number;
  isMicOn: boolean;
}

export function AudioContextMenu({
  isOpen,
  onClose,
  devices,
  selectedDeviceId,
  onSelectDevice,
  voiceIsolation,
  onToggleVoiceIsolation,
  echoCancellation,
  onToggleEchoCancellation,
  noiseSuppression,
  onChangeNoiseSuppression,
  audioLevel,
  isMicOn
}: AudioContextMenuProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <div key="audio-context-menu" className="fixed inset-0 z-40" onClick={onClose}>
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-20 left-4 sm:left-1/2 sm:-translate-x-64 w-80 sm:w-88 apple-glass bg-white/95 dark:bg-[#141416]/95 backdrop-blur-2xl border border-black/10 dark:border-white/15 rounded-3xl p-4 shadow-2xl text-black dark:text-white font-sans flex flex-col gap-4 z-50 select-none"
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-2 border-b border-black/10 dark:border-white/10">
            <div className="flex items-center gap-2">
              <Mic className="w-4 h-4 text-black/70 dark:text-white/70" />
              <span className="text-sm font-semibold text-black dark:text-white">Audio</span>
            </div>
            <span className="text-[11px] font-mono tabular-nums text-black/55 dark:text-white/50 flex items-center gap-1.5">
              <span className="w-1.5 h-1.5 rounded-full transition-colors" style={{ backgroundColor: isMicOn && audioLevel > 5 ? '#22c55e' : '#71717a' }} />
              {isMicOn ? `${audioLevel}%` : 'Muted'}
            </span>
          </div>

          {/* Microphones List */}
          <div>
            <div className="text-[11px] font-medium text-black/55 dark:text-white/50 mb-1.5">
              Microphone
            </div>
            <div className="max-h-36 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
              {devices.map((device, idx) => {
                const isSelected = selectedDeviceId === device.deviceId || (!selectedDeviceId && idx === 0);
                return (
                  <button
                    key={device.deviceId || `mic_${idx}`}
                    type="button"
                    onClick={() => onSelectDevice(device.deviceId)}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                      isSelected ? 'bg-black/10 dark:bg-white/15 text-black dark:text-white font-medium' : 'text-black/70 dark:text-white/70 hover:bg-black/5 dark:hover:bg-white/5 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    <span className="truncate pr-2">{device.label || `Microphone ${idx + 1}`}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-black dark:text-white shrink-0" />}
                  </button>
                );
              })}
              {devices.length === 0 && (
                <div className="text-xs text-black/45 dark:text-white/40 px-3 py-2">Default microphone</div>
              )}
            </div>
          </div>

          {/* Audio Options */}
          <div className="space-y-1.5 pt-2 border-t border-black/10 dark:border-white/10">
            <button
              type="button"
              role="switch"
              aria-checked={voiceIsolation}
              onClick={onToggleVoiceIsolation}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors text-xs cursor-pointer"
            >
              <div className="flex items-center gap-2 text-black/90 dark:text-white/90">
                <ShieldCheck className="w-3.5 h-3.5 text-black/60 dark:text-white/60" />
                <span>Voice isolation</span>
              </div>
              <div className={`w-8 h-4 rounded-full transition-colors relative ${voiceIsolation ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'}`}>
                <div className={`w-3 h-3 rounded-full bg-white dark:bg-black absolute top-0.5 left-0.5 transition-transform ${voiceIsolation ? 'translate-x-4' : 'translate-x-0'}`} />
              </div>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={echoCancellation}
              onClick={onToggleEchoCancellation}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors text-xs cursor-pointer"
            >
              <div className="flex items-center gap-2 text-black/90 dark:text-white/90">
                <Waves className="w-3.5 h-3.5 text-black/60 dark:text-white/60" />
                <span>Echo cancellation</span>
              </div>
              <div className={`w-8 h-4 rounded-full transition-colors relative ${echoCancellation ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'}`}>
                <div className={`w-3 h-3 rounded-full bg-white dark:bg-black absolute top-0.5 left-0.5 transition-transform ${echoCancellation ? 'translate-x-4' : 'translate-x-0'}`} />
              </div>
            </button>
          </div>

          {/* Noise Reduction */}
          <div className="pt-2 border-t border-black/10 dark:border-white/10">
            <div className="text-[11px] font-medium text-black/55 dark:text-white/50 mb-1.5">
              Noise reduction
            </div>
            <div className="grid grid-cols-4 gap-1 p-1 bg-black/5 dark:bg-black/40 rounded-xl text-xs text-center">
              {(['high', 'medium', 'low', 'off'] as const).map((level) => (
                <button
                  key={level}
                  type="button"
                  onClick={() => onChangeNoiseSuppression(level)}
                  className={`py-1.5 rounded-lg capitalize font-medium text-[11px] transition-all cursor-pointer ${
                    noiseSuppression === level ? 'bg-black text-white dark:bg-white dark:text-black font-semibold shadow-sm' : 'text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white'
                  }`}
                >
                  {level}
                </button>
              ))}
            </div>
          </div>

          <div className="pt-2 border-t border-black/10 dark:border-white/10 text-[11px] text-black/55 dark:text-white/50 flex items-center justify-between">
            <span>Push to talk</span>
            <kbd className="px-1.5 py-0.5 rounded-md bg-black/5 dark:bg-white/10 font-mono text-[10px] text-black/80 dark:text-white/80">
              Space
            </kbd>
          </div>
        </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
