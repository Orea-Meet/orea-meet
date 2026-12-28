/**
 * Orea Meet Media Manager
 * Production-grade hardware access following Google Meet & Zoom standards:
 * - Genuine camera & microphone streams only.
 * - Zero synthetic or fake mock tracks.
 * - When camera/mic is denied, absent, or toggled off, tracks are cleanly omitted/stopped
 *   and UI states accurately reflect "Camera Off" and "Mic Muted" with avatar placeholders.
 */

export interface MediaAcquireOptions {
  audioDeviceId?: string;
  videoDeviceId?: string;
  wantAudio?: boolean;
  wantVideo?: boolean;
  resolution?: '360p' | '720p' | '1080p';
}

export type HardwareDeviceStatus = 'active' | 'off' | 'denied' | 'not-found' | 'unsupported';

export function getMediaUnavailableMessage(): string {
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'Camera and microphone require HTTPS on LAN devices. Open localhost on this computer or configure HTTPS for this address.';
  }
  return 'Camera and microphone are unavailable in this browser. Check browser support and site permissions.';
}

export interface MediaAcquireResult {
  stream: MediaStream;
  hasAudio: boolean;
  hasVideo: boolean;
  micStatus: HardwareDeviceStatus;
  cameraStatus: HardwareDeviceStatus;
  errorMessage?: string;
}

const RESOLUTION_CONSTRAINTS: Record<string, { width: { ideal: number }; height: { ideal: number } }> = {
  '360p': { width: { ideal: 640 }, height: { ideal: 360 } },
  '720p': { width: { ideal: 1280 }, height: { ideal: 720 } },
  '1080p': { width: { ideal: 1920 }, height: { ideal: 1080 } },
};

/**
 * Acquire genuine user media stream.
 * In accordance with Zoom / Google Meet:
 * - If video is denied or not found, only audio is acquired.
 * - If audio is denied or not found, only video is acquired.
 * - If both are denied/unavailable, returns a clean empty MediaStream (0 tracks)
 *   without inserting any fake dummy tracks.
 */
export async function acquireLocalMedia(options: MediaAcquireOptions = {}): Promise<MediaAcquireResult> {
  const {
    audioDeviceId,
    videoDeviceId,
    wantAudio = true,
    wantVideo = true,
    resolution = '720p',
  } = options;

  const resultStream = new MediaStream();

  if (typeof navigator === 'undefined' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return {
      stream: resultStream,
      hasAudio: false,
      hasVideo: false,
      micStatus: 'unsupported',
      cameraStatus: 'unsupported',
      errorMessage: getMediaUnavailableMessage(),
    };
  }

  // If user requested neither audio nor video, return clean empty stream
  if (!wantAudio && !wantVideo) {
    return {
      stream: resultStream,
      hasAudio: false,
      hasVideo: false,
      micStatus: 'off',
      cameraStatus: 'off',
    };
  }

  const res = RESOLUTION_CONSTRAINTS[resolution] || RESOLUTION_CONSTRAINTS['720p'];

  const audioConstraints: boolean | MediaTrackConstraints = wantAudio
    ? audioDeviceId
      ? { deviceId: { ideal: audioDeviceId }, echoCancellation: true, noiseSuppression: true }
      : { echoCancellation: true, noiseSuppression: true }
    : false;

  const videoConstraints: boolean | MediaTrackConstraints = wantVideo
    ? videoDeviceId
      ? { deviceId: { ideal: videoDeviceId }, ...res }
      : { ...res }
    : false;

  let micStatus: HardwareDeviceStatus = wantAudio ? 'off' : 'off';
  let cameraStatus: HardwareDeviceStatus = wantVideo ? 'off' : 'off';
  let errorMessage: string | undefined;

  // Step 1: Attempt to acquire both requested tracks together
  if (wantAudio && wantVideo) {
    try {
      const fullStream = await navigator.mediaDevices.getUserMedia({
        audio: audioConstraints,
        video: videoConstraints,
      });

      fullStream.getTracks().forEach((track) => resultStream.addTrack(track));
      micStatus = 'active';
      cameraStatus = 'active';

      return {
        stream: resultStream,
        hasAudio: true,
        hasVideo: true,
        micStatus,
        cameraStatus,
      };
    } catch (err: unknown) {
      // In web sandbox/iframe environments, dual device acquisition often prompts individually; evaluate separately
    }
  }

  // Step 2: Acquire microphone if requested and not yet captured
  if (wantAudio && resultStream.getAudioTracks().length === 0) {
    try {
      const aStream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      const aTrack = aStream.getAudioTracks()[0];
      if (aTrack) {
        resultStream.addTrack(aTrack);
        micStatus = 'active';
      }
    } catch (err: unknown) {
      const error = err as { name?: string; message?: string };
      if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
        micStatus = 'denied';
      } else if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
        micStatus = 'not-found';
      } else {
        micStatus = 'denied';
      }
      errorMessage = `Microphone: ${error?.name || 'Unavailable'}`;
    }
  }

  // Step 3: Acquire camera if requested and not yet captured
  if (wantVideo && resultStream.getVideoTracks().length === 0) {
    try {
      const vStream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints });
      const vTrack = vStream.getVideoTracks()[0];
      if (vTrack) {
        resultStream.addTrack(vTrack);
        cameraStatus = 'active';
      }
    } catch (err: unknown) {
      const error = err as { name?: string; message?: string };
      if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
        cameraStatus = 'denied';
      } else if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
        cameraStatus = 'not-found';
      } else {
        cameraStatus = 'denied';
      }
      const camErr = `Camera: ${error?.name || 'Unavailable'}`;
      errorMessage = errorMessage ? `${errorMessage}, ${camErr}` : camErr;
    }
  }

  return {
    stream: resultStream,
    hasAudio: resultStream.getAudioTracks().length > 0,
    hasVideo: resultStream.getVideoTracks().length > 0,
    micStatus,
    cameraStatus,
    errorMessage,
  };
}

/**
 * Stop and release all physical tracks on a MediaStream.
 * Shuts down hardware camera and microphone indicator lights.
 */
export function stopAllMediaTracks(stream: MediaStream | null | undefined): void {
  if (!stream) return;
  try {
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {}
    });
  } catch {}
}
