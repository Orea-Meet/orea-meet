import { motion, AnimatePresence } from 'motion/react';
import { Check, Video, Sparkles, FlipHorizontal, ShieldAlert, SlidersHorizontal, Wand2, Headphones } from 'lucide-react';
import type { BackgroundBlurEffect, VideoColorEffect } from '../../media/video-effects';

interface VideoContextMenuProps {
  isOpen: boolean;
  onClose: () => void;
  devices: MediaDeviceInfo[];
  selectedDeviceId: string;
  onSelectDevice: (deviceId: string) => void;
  backgroundEffect: BackgroundBlurEffect;
  onChangeBackground: (effect: BackgroundBlurEffect) => void;
  videoEffect: VideoColorEffect;
  onChangeVideoEffect: (effect: VideoColorEffect) => void;
  mirrorVideo: boolean;
  onToggleMirror: () => void;
  hdQuality: boolean;
  onToggleHd: () => void;
  lowBandwidth: boolean;
  onToggleLowBandwidth: () => void;
  audioOnlyMode: boolean;
  onToggleAudioOnly: () => void;
}

export function VideoContextMenu({
  isOpen,
  onClose,
  devices,
  selectedDeviceId,
  onSelectDevice,
  backgroundEffect,
  onChangeBackground,
  videoEffect,
  onChangeVideoEffect,
  mirrorVideo,
  onToggleMirror,
  hdQuality,
  onToggleHd,
  lowBandwidth,
  onToggleLowBandwidth,
  audioOnlyMode,
  onToggleAudioOnly
}: VideoContextMenuProps) {
  return (
    <AnimatePresence>
      {isOpen && (
        <div key="video-context-menu" className="fixed inset-0 z-40" onClick={onClose}>
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.96 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 8, scale: 0.96 }}
          transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-20 left-4 sm:left-1/2 sm:-translate-x-44 w-80 sm:w-88 apple-glass bg-white/95 dark:bg-[#141416]/95 backdrop-blur-2xl border border-black/10 dark:border-white/15 rounded-3xl p-4 shadow-2xl text-black dark:text-white font-sans flex flex-col gap-4 z-50 select-none"
        >
          {/* Header */}
          <div className="flex items-center justify-between pb-2 border-b border-black/10 dark:border-white/10">
            <div className="flex items-center gap-2">
              <Video className="w-4 h-4 text-black/70 dark:text-white/70" />
              <span className="text-sm font-semibold text-black dark:text-white">Video</span>
            </div>
          </div>

          {/* Camera Selection */}
          <div>
            <div className="text-[11px] font-medium text-black/55 dark:text-white/50 mb-1.5">
              Camera
            </div>
            <div className="max-h-36 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
              {devices.map((device, idx) => {
                const isSelected = selectedDeviceId === device.deviceId || (!selectedDeviceId && idx === 0);
                return (
                  <button
                    key={device.deviceId || `cam_${idx}`}
                    type="button"
                    onClick={() => onSelectDevice(device.deviceId)}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                      isSelected ? 'bg-black/10 dark:bg-white/15 text-black dark:text-white font-medium' : 'text-black/70 dark:text-white/70 hover:bg-black/5 dark:hover:bg-white/5 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    <span className="truncate pr-2">{device.label || `Camera ${idx + 1}`}</span>
                    {isSelected && <Check className="w-3.5 h-3.5 text-black dark:text-white shrink-0" />}
                  </button>
                );
              })}
              {devices.length === 0 && (
                <div className="text-xs text-black/45 dark:text-white/40 px-3 py-2">Default camera</div>
              )}
            </div>
          </div>

          {/* Background Blur */}
          <div className="space-y-1.5 pt-2 border-t border-black/10 dark:border-white/10">
            <div className="text-[11px] font-medium text-black/55 dark:text-white/50 flex items-center justify-between">
              <span>Background blur</span>
              <Sparkles className="w-3 h-3 text-black/45 dark:text-white/40" />
            </div>
            <div className="grid grid-cols-4 gap-1 p-1 bg-black/5 dark:bg-black/40 rounded-xl text-center text-xs">
              {[
                { id: 'none', label: 'Off' },
                { id: 'blur-focus', label: 'Focus' },
                { id: 'blur-light', label: 'Soft' },
                { id: 'blur-heavy', label: 'Deep' }
              ].map((bg) => (
                <button
                  key={bg.id}
                  type="button"
                  onClick={() => onChangeBackground(bg.id as BackgroundBlurEffect)}
                  className={`py-1.5 px-1.5 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                    backgroundEffect === bg.id
                      ? 'bg-black text-white dark:bg-white dark:text-black shadow-sm font-semibold'
                      : 'text-black/65 dark:text-white/65 hover:text-black dark:hover:text-white'
                  }`}
                >
                  {bg.label}
                </button>
              ))}
            </div>
          </div>

          {/* Color Tone */}
          <div className="space-y-1.5 pt-2 border-t border-black/10 dark:border-white/10">
            <div className="text-[11px] font-medium text-black/55 dark:text-white/50 flex items-center justify-between">
              <span>Color tone</span>
              <Wand2 className="w-3 h-3 text-black/45 dark:text-white/40" />
            </div>
            <div className="grid grid-cols-5 gap-1 p-1 bg-black/5 dark:bg-black/40 rounded-xl text-center text-xs">
              {[
                { id: 'none', label: 'Normal' },
                { id: 'studio', label: 'Studio' },
                { id: 'mono', label: 'Mono' },
                { id: 'warm', label: 'Warm' },
                { id: 'cool', label: 'Cool' }
              ].map((eff) => (
                <button
                  key={eff.id}
                  type="button"
                  onClick={() => onChangeVideoEffect(eff.id as VideoColorEffect)}
                  className={`py-1.5 px-1 rounded-lg text-[11px] font-medium transition-all cursor-pointer ${
                    videoEffect === eff.id
                      ? 'bg-black text-white dark:bg-white dark:text-black shadow-sm font-semibold'
                      : 'text-black/65 dark:text-white/65 hover:text-black dark:hover:text-white'
                  }`}
                >
                  {eff.label}
                </button>
              ))}
            </div>
          </div>

          {/* Video Options */}
          <div className="space-y-1 pt-2 border-t border-black/10 dark:border-white/10">
            <button
              type="button"
              role="switch"
              aria-checked={mirrorVideo}
              onClick={onToggleMirror}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors text-xs cursor-pointer"
            >
              <div className="flex items-center gap-2 text-black/90 dark:text-white/90">
                <FlipHorizontal className="w-3.5 h-3.5 text-black/60 dark:text-white/60" />
                <span>Mirror video</span>
              </div>
              <div className={`w-8 h-4 rounded-full transition-colors relative ${mirrorVideo ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'}`}>
                <div className={`w-3 h-3 rounded-full bg-white dark:bg-black absolute top-0.5 left-0.5 transition-transform ${mirrorVideo ? 'translate-x-4' : 'translate-x-0'}`} />
              </div>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={hdQuality}
              onClick={onToggleHd}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors text-xs cursor-pointer"
            >
              <div className="flex items-center gap-2 text-black/90 dark:text-white/90">
                <SlidersHorizontal className="w-3.5 h-3.5 text-black/60 dark:text-white/60" />
                <span>HD (1080p)</span>
              </div>
              <div className={`w-8 h-4 rounded-full transition-colors relative ${hdQuality ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'}`}>
                <div className={`w-3 h-3 rounded-full bg-white dark:bg-black absolute top-0.5 left-0.5 transition-transform ${hdQuality ? 'translate-x-4' : 'translate-x-0'}`} />
              </div>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={lowBandwidth}
              onClick={onToggleLowBandwidth}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors text-xs cursor-pointer"
            >
              <div className="flex items-center gap-2 text-black/90 dark:text-white/90">
                <ShieldAlert className="w-3.5 h-3.5 text-black/60 dark:text-white/60" />
                <span>Low bandwidth</span>
              </div>
              <div className={`w-8 h-4 rounded-full transition-colors relative ${lowBandwidth ? 'bg-black dark:bg-white' : 'bg-black/20 dark:bg-white/20'}`}>
                <div className={`w-3 h-3 rounded-full bg-white dark:bg-black absolute top-0.5 left-0.5 transition-transform ${lowBandwidth ? 'translate-x-4' : 'translate-x-0'}`} />
              </div>
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={audioOnlyMode}
              onClick={onToggleAudioOnly}
              className="w-full flex items-center justify-between px-3 py-2 rounded-xl hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors text-xs cursor-pointer"
            >
              <div className="flex items-center gap-2 text-black/90 dark:text-white/90">
                <Headphones className="w-3.5 h-3.5 text-black/60 dark:text-white/60" />
                <span>Audio only</span>
              </div>
              <div className={`w-8 h-4 rounded-full transition-colors relative ${audioOnlyMode ? 'bg-emerald-500' : 'bg-black/20 dark:bg-white/20'}`}>
                <div className={`w-3 h-3 rounded-full bg-white absolute top-0.5 left-0.5 transition-transform ${audioOnlyMode ? 'translate-x-4' : 'translate-x-0'}`} />
              </div>
            </button>
          </div>
        </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
