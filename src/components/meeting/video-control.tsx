import { Video, VideoOff } from 'lucide-react';
import { IconButton } from '../icon-button';
import { VideoContextMenu } from './video-menu';

export function VideoControl({
  isVideoOn,
  handleToggleVideo,
  showVideoMenu,
  setShowVideoMenu,
  videoInputDevices,
  selectedVideoDeviceId,
  switchVideoDevice,
  backgroundEffect,
  setBackgroundEffect,
  videoEffect,
  setVideoEffect,
  mirrorVideo,
  setMirrorVideo,
  hdQuality,
  setHdQuality,
  lowBandwidth,
  setLowBandwidth,
  audioOnlyMode,
  onToggleAudioOnly,
  showToast
}: any) {
  const blurLabels: Record<string, string> = {
    none: 'Off',
    'blur-focus': 'Focus',
    'blur-light': 'Soft',
    'blur-heavy': 'Deep'
  };
  const effectLabels: Record<string, string> = {
    none: 'Normal',
    studio: 'Studio',
    mono: 'Mono',
    warm: 'Warm',
    cool: 'Cool'
  };

  return (
    <div className="relative flex items-center">
      <IconButton
        icon={isVideoOn ? <Video className="w-4 h-4 sm:w-5 sm:h-5" /> : <VideoOff className="w-4 h-4 sm:w-5 sm:h-5" />}
        onClick={handleToggleVideo}
        onContextMenu={(e) => {
          e.preventDefault();
          setShowVideoMenu(!showVideoMenu);
        }}
        isActive={!isVideoOn}
        className={!isVideoOn ? 'bg-red-500/20 text-red-500 dark:text-red-400 hover:bg-red-500/30' : 'text-primary hover:bg-black/10 dark:hover:bg-white/10'}
        title={isVideoOn ? 'Turn Off Camera (Right-click for options)' : 'Turn On Camera (Right-click for options)'}
      />

      <VideoContextMenu
        isOpen={showVideoMenu}
        onClose={() => setShowVideoMenu(false)}
        devices={videoInputDevices}
        selectedDeviceId={selectedVideoDeviceId}
        onSelectDevice={switchVideoDevice}
        backgroundEffect={backgroundEffect || 'none'}
        onChangeBackground={(eff) => {
          setBackgroundEffect?.(eff);
          showToast(`Background Blur: ${blurLabels[eff] || eff}`);
        }}
        videoEffect={videoEffect || 'none'}
        onChangeVideoEffect={(eff) => {
          setVideoEffect?.(eff);
          showToast(`Video Effect: ${effectLabels[eff] || eff}`);
        }}
        mirrorVideo={mirrorVideo !== false}
        onToggleMirror={() => {
          const next = !(mirrorVideo !== false);
          setMirrorVideo?.(next);
          showToast(next ? 'Video mirrored' : 'Video un-mirrored');
        }}
        hdQuality={hdQuality}
        onToggleHd={() => {
          setHdQuality(!hdQuality);
          showToast(!hdQuality ? 'HD Quality enabled' : 'Standard Quality enabled');
        }}
        lowBandwidth={lowBandwidth}
        onToggleLowBandwidth={() => {
          setLowBandwidth(!lowBandwidth);
          showToast(!lowBandwidth ? 'Low Bandwidth mode active' : 'Standard Bandwidth mode');
        }}
        audioOnlyMode={!!audioOnlyMode}
        onToggleAudioOnly={() => onToggleAudioOnly?.()}
      />
    </div>
  );
}
