import type { BackgroundBlurEffect, VideoColorEffect } from '../media/video-effects';

const VALID_BLUR_EFFECTS: BackgroundBlurEffect[] = ['none', 'blur-focus', 'blur-light', 'blur-heavy'];
const VALID_VIDEO_EFFECTS: VideoColorEffect[] = ['none', 'studio', 'mono', 'warm', 'cool'];

const DEFAULT_APP_SETTINGS = {
  joinWithMicMuted: false,
  joinWithVideoOff: false,
  audioDeviceId: '',
  videoDeviceId: '',
  audioOutputDeviceId: '',
  voiceIsolation: true,
  echoCancellation: true,
  noiseSuppression: 'high' as 'high' | 'medium' | 'low' | 'off',
  mirrorVideo: true,
  hdQuality: true,
  lowBandwidth: false,
  audioOnlyMode: false,
  backgroundEffect: 'none' as BackgroundBlurEffect,
  videoEffect: 'none' as VideoColorEffect,
  shareSystemAudio: true
};

export type AppSettings = typeof DEFAULT_APP_SETTINGS;

export function getStoredAppSettings(): AppSettings {
  try {
    const raw = localStorage.getItem('orea_app_settings');
    if (!raw) return DEFAULT_APP_SETTINGS;
    const parsed = JSON.parse(raw);
    const merged = { ...DEFAULT_APP_SETTINGS, ...parsed };
    if (!VALID_BLUR_EFFECTS.includes(merged.backgroundEffect)) {
      merged.backgroundEffect = 'none';
    }
    if (!VALID_VIDEO_EFFECTS.includes(merged.videoEffect)) {
      merged.videoEffect = 'none';
    }
    return merged;
  } catch {
    return DEFAULT_APP_SETTINGS;
  }
}

export function saveAppSettings(settings: Partial<AppSettings>) {
  try {
    const merged = { ...getStoredAppSettings(), ...settings };
    localStorage.setItem('orea_app_settings', JSON.stringify(merged));
  } catch {}
}
