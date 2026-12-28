import { MonitorUp } from 'lucide-react';
import { IconButton } from '../icon-button';
import { ShareContextMenu } from './share-menu';

export function ShareControl({
  isScreenSharing,
  handleToggleShare,
  showShareMenu,
  setShowShareMenu,
  shareSystemAudio,
  setShareSystemAudio,
  showToast
}: any) {
  return (
    <div className="relative flex items-center">
      <IconButton
        icon={<MonitorUp className="w-4 h-4 sm:w-5 sm:h-5" />}
        onClick={() => {
          if (isScreenSharing) {
            handleToggleShare();
          } else {
            setShowShareMenu(!showShareMenu);
          }
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          setShowShareMenu(!showShareMenu);
        }}
        isActive={isScreenSharing}
        className={isScreenSharing ? 'bg-emerald-500/20 text-emerald-500 dark:text-emerald-400 hover:bg-emerald-500/30' : 'text-primary hover:bg-black/10 dark:hover:bg-white/10'}
        title={isScreenSharing ? 'Stop Sharing' : 'Share Screen & Audio'}
      />

      <ShareContextMenu
        isOpen={showShareMenu}
        onClose={() => setShowShareMenu(false)}
        isSharing={isScreenSharing}
        onStartShare={(mode) => {
          if (!isScreenSharing) handleToggleShare(mode);
          setShowShareMenu(false);
        }}
        onStopShare={() => {
          if (isScreenSharing) handleToggleShare();
          setShowShareMenu(false);
        }}
        shareSystemAudio={!!shareSystemAudio}
        onToggleShareSystemAudio={() => {
          const next = !shareSystemAudio;
          setShareSystemAudio?.(next);
          showToast?.(next ? 'System audio sharing enabled' : 'System audio sharing disabled');
        }}
      />
    </div>
  );
}
