import { motion, AnimatePresence } from 'motion/react';
import { MessageSquare, Smile, MoreHorizontal, Hand } from 'lucide-react';
import { IconButton } from '../icon-button';
import { AudioControl } from './audio-control';
import { VideoControl } from './video-control';
import { ShareControl } from './share-control';
import { MoreContextMenu } from './more-menu';

export function MeetingToolbar(props: any) {
  const {
    showControls,
    activePanel,
    setActivePanel,
    participants,
    isHost,
    deviceCapabilities,

    // Audio
    isMicOn, isPushToTalkActive, handleToggleMic, showAudioMenu, setShowAudioMenu, audioInputDevices,
    selectedAudioDeviceId, switchAudioDevice, voiceIsolation, setVoiceIsolation,
    echoCancellation, setEchoCancellation, noiseSuppression, setNoiseSuppression, audioLevel,

    // Video
    isVideoOn, handleToggleVideo, showVideoMenu, setShowVideoMenu, videoInputDevices,
    selectedVideoDeviceId, switchVideoDevice, backgroundEffect, setBackgroundEffect,
    videoEffect, setVideoEffect,
    mirrorVideo, setMirrorVideo, hdQuality, setHdQuality, lowBandwidth, setLowBandwidth,
    audioOnlyMode, onToggleAudioOnly,

    // Share
    isScreenSharing, handleToggleShare, showShareMenu, setShowShareMenu,
    shareSystemAudio, setShareSystemAudio,

    // Reactions & Hand Raise
    showReactionPicker, setShowReactionPicker, handleSendReaction,
    isHandRaised, handleToggleRaiseHand,

    // More Context Menu
    showMoreMenu, setShowMoreMenu,
    copyInviteLink,
    onOpenShortcuts,

    // Meeting state
    setShowLeaveModal, handleLeaveCall, unreadChatCount, showToast
  } = props;

  return (
    <AnimatePresence>
      {(showControls || activePanel || showReactionPicker || showAudioMenu || showVideoMenu || showShareMenu || showMoreMenu) && (
        <motion.div
          key="meeting-toolbar"
          initial={{ opacity: 0, y: 20, scale: 0.97 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 20, scale: 0.97 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="fixed bottom-3.5 sm:bottom-5 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-24px)] max-w-[440px] sm:w-auto sm:max-w-[96vw] pointer-events-auto"
        >
          {/* Reaction Picker Popover (Desktop) */}
          <AnimatePresence>
            {showReactionPicker && (
              <div key="reaction-picker-popover">
                <div
                  className="fixed inset-0 z-40"
                  onClick={(e) => {
                    e.stopPropagation();
                    setShowReactionPicker(false);
                  }}
                />
                <motion.div
                  initial={{ opacity: 0, y: 10, scale: 0.9 }}
                  animate={{ opacity: 1, y: 0, scale: 1 }}
                  exit={{ opacity: 0, y: 10, scale: 0.9 }}
                  transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute bottom-16 sm:bottom-18 left-1/2 -translate-x-1/2 apple-glass bg-white/95 dark:bg-[#141416]/95 border border-black/10 dark:border-white/20 rounded-2xl p-2 flex items-center gap-1.5 z-50 shadow-2xl backdrop-blur-2xl"
                >
                  {['👍', '❤️', '👏', '🎉', '🔥', '💡'].map((emoji) => (
                    <button
                      key={emoji}
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        handleSendReaction(emoji);
                      }}
                      className="w-10 h-10 rounded-xl hover:bg-black/10 dark:hover:bg-white/15 active:scale-115 flex items-center justify-center text-xl transition-all cursor-pointer touch-manipulation select-none"
                    >
                      {emoji}
                    </button>
                  ))}
                </motion.div>
              </div>
            )}
          </AnimatePresence>

          <div className="apple-glass bg-white/92 dark:bg-[#16161a]/92 border border-black/10 dark:border-white/[0.12] px-2.5 sm:px-3 py-1.5 sm:py-2 flex items-center justify-between sm:justify-center gap-1 sm:gap-1.5 rounded-[24px] shadow-2xl">
            <AudioControl
              deviceCapabilities={deviceCapabilities}
              isMicOn={isMicOn} isPushToTalkActive={isPushToTalkActive} handleToggleMic={handleToggleMic}
              showAudioMenu={showAudioMenu} setShowAudioMenu={setShowAudioMenu}
              audioInputDevices={audioInputDevices} selectedAudioDeviceId={selectedAudioDeviceId}
              switchAudioDevice={switchAudioDevice}
              voiceIsolation={voiceIsolation} setVoiceIsolation={setVoiceIsolation}
              echoCancellation={echoCancellation} setEchoCancellation={setEchoCancellation}
              noiseSuppression={noiseSuppression} setNoiseSuppression={setNoiseSuppression}
              audioLevel={audioLevel} showToast={showToast}
            />

            <VideoControl
              deviceCapabilities={deviceCapabilities}
              isVideoOn={isVideoOn} handleToggleVideo={handleToggleVideo}
              showVideoMenu={showVideoMenu} setShowVideoMenu={setShowVideoMenu}
              videoInputDevices={videoInputDevices} selectedVideoDeviceId={selectedVideoDeviceId}
              switchVideoDevice={switchVideoDevice}
              backgroundEffect={backgroundEffect} setBackgroundEffect={setBackgroundEffect}
              videoEffect={videoEffect} setVideoEffect={setVideoEffect}
              mirrorVideo={mirrorVideo} setMirrorVideo={setMirrorVideo}
              hdQuality={hdQuality} setHdQuality={setHdQuality}
              lowBandwidth={lowBandwidth} setLowBandwidth={setLowBandwidth}
              audioOnlyMode={audioOnlyMode} onToggleAudioOnly={onToggleAudioOnly}
              showToast={showToast}
            />

            <ShareControl
              isScreenSharing={isScreenSharing} handleToggleShare={handleToggleShare}
              showShareMenu={showShareMenu} setShowShareMenu={setShowShareMenu}
              shareSystemAudio={shareSystemAudio} setShareSystemAudio={setShareSystemAudio}
              showToast={showToast}
            />

            <div className="relative shrink-0">
              <IconButton
                id="btn-meeting-chat-toggle"
                icon={<MessageSquare className="w-4 h-4 sm:w-5 sm:h-5" />}
                onClick={() => setActivePanel(activePanel === 'chat' ? null : 'chat')}
                isActive={activePanel === 'chat'}
                className={activePanel === 'chat' ? 'bg-black text-white dark:bg-white dark:text-black' : 'text-primary hover:bg-black/10 dark:hover:bg-white/10'}
                title="Chat"
              />
              {unreadChatCount > 0 && activePanel !== 'chat' && (
                <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-4 px-1 items-center justify-center rounded-full bg-red-500 text-[9px] font-bold text-white ring-2 ring-white dark:ring-[#121214]">
                  {unreadChatCount > 99 ? '99+' : unreadChatCount}
                </span>
              )}
            </div>

            <div className="relative shrink-0">
              <IconButton
                id="btn-meeting-raise-hand"
                icon={<Hand className="w-4 h-4 sm:w-5 sm:h-5" />}
                onClick={handleToggleRaiseHand}
                isActive={!!isHandRaised}
                className={
                  isHandRaised
                    ? 'bg-amber-500/20 text-amber-600 dark:text-amber-300 ring-1 ring-amber-500/40'
                    : 'text-primary hover:bg-black/10 dark:hover:bg-white/10'
                }
                title={isHandRaised ? 'Lower Hand (H)' : 'Raise Hand (H)'}
              />
            </div>

            <div className="relative shrink-0 hidden sm:flex">
              <IconButton
                id="btn-meeting-emoji-picker"
                icon={<Smile className="w-4 h-4 sm:w-5 sm:h-5" />}
                onClick={(e) => {
                  e.stopPropagation();
                  setShowReactionPicker(!showReactionPicker);
                }}
                isActive={showReactionPicker}
                className={showReactionPicker ? 'bg-black/10 dark:bg-white/20 text-primary' : 'text-primary hover:bg-black/10 dark:hover:bg-white/10'}
                title="Send Reaction"
              />
            </div>

            <div className="relative shrink-0">
              <IconButton
                id="btn-meeting-more-menu"
                icon={<MoreHorizontal className="w-4 h-4 sm:w-5 sm:h-5" />}
                onClick={(e) => {
                  e.stopPropagation();
                  setShowMoreMenu?.(!showMoreMenu);
                }}
                isActive={showMoreMenu}
                className={showMoreMenu ? 'bg-black/10 dark:bg-white/20 text-primary' : 'text-primary hover:bg-black/10 dark:hover:bg-white/10'}
                title="More Options"
              />
              <MoreContextMenu
                isOpen={!!showMoreMenu}
                onClose={() => setShowMoreMenu?.(false)}
                onCopyLink={copyInviteLink || (() => {})}
                onOpenActivities={() => setActivePanel(activePanel === 'activities' ? null : 'activities')}
                onOpenSettings={() => setActivePanel(activePanel === 'settings' ? null : 'settings')}
                onOpenShortcuts={onOpenShortcuts}
                onSendReaction={handleSendReaction}
                audioOnlyMode={!!audioOnlyMode}
                onToggleAudioOnly={onToggleAudioOnly}
              />
            </div>

            {/* Leave / End Call */}
            <motion.button
              id="btn-leave-meeting"
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              onClick={() => {
                if (isHost && participants.length > 1) {
                  setShowLeaveModal(true);
                } else {
                  handleLeaveCall();
                }
              }}
              className="bg-[#D92D20] hover:bg-[#B42318] text-white font-semibold text-xs sm:text-sm rounded-full px-4 sm:px-5 py-2.5 transition-colors shadow-md whitespace-nowrap shrink-0 cursor-pointer touch-manipulation"
              title="Leave Meeting"
            >
              <span>Leave Call</span>
            </motion.button>

          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
