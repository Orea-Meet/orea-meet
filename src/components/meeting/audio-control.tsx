import { Mic, MicOff } from 'lucide-react';
import { IconButton } from '../icon-button';
import { AudioContextMenu } from './audio-menu';

export function AudioControl({
  isMicOn,
  isPushToTalkActive,
  handleToggleMic,
  showAudioMenu,
  setShowAudioMenu,
  audioInputDevices,
  selectedAudioDeviceId,
  switchAudioDevice,
  voiceIsolation,
  setVoiceIsolation,
  echoCancellation,
  setEchoCancellation,
  noiseSuppression,
  setNoiseSuppression,
  audioLevel,
  showToast
}: any) {
  return (
    <div className="relative flex items-center">
      <IconButton
        icon={isMicOn ? <Mic className="w-4 h-4 sm:w-5 sm:h-5" /> : <MicOff className="w-4 h-4 sm:w-5 sm:h-5" />}
        onClick={handleToggleMic}
        onContextMenu={(e) => {
          e.preventDefault();
          setShowAudioMenu(!showAudioMenu);
        }}
        isActive={!isMicOn || isPushToTalkActive}
        className={
          isPushToTalkActive
            ? 'bg-emerald-500/25 text-emerald-500 dark:text-emerald-400 ring-2 ring-emerald-500/40'
            : !isMicOn
            ? 'bg-red-500/20 text-red-500 dark:text-red-400 hover:bg-red-500/30'
            : 'text-primary hover:bg-black/10 dark:hover:bg-white/10'
        }
        title={
          isPushToTalkActive
            ? 'Push-to-Talk active — release Space to mute'
            : isMicOn
            ? 'Mute (Right-click for options)'
            : 'Unmute or hold Spacebar to talk (Right-click for options)'
        }
      />

      <AudioContextMenu
        isOpen={showAudioMenu}
        onClose={() => setShowAudioMenu(false)}
        devices={audioInputDevices}
        selectedDeviceId={selectedAudioDeviceId}
        onSelectDevice={switchAudioDevice}
        voiceIsolation={voiceIsolation}
        onToggleVoiceIsolation={() => {
          setVoiceIsolation(!voiceIsolation);
          showToast(!voiceIsolation ? 'Voice isolation active' : 'Voice isolation disabled');
        }}
        echoCancellation={echoCancellation}
        onToggleEchoCancellation={() => {
          setEchoCancellation(!echoCancellation);
          showToast(!echoCancellation ? 'Echo cancellation active' : 'Echo cancellation disabled');
        }}
        noiseSuppression={noiseSuppression}
        onChangeNoiseSuppression={(level: string) => {
          setNoiseSuppression(level);
          showToast(`Noise suppression set to ${level}`);
        }}
        audioLevel={audioLevel}
        isMicOn={isMicOn}
      />
    </div>
  );
}
