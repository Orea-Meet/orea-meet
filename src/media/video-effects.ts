export type BackgroundBlurEffect = 'none' | 'blur-focus' | 'blur-light' | 'blur-heavy';
export type VideoColorEffect = 'none' | 'studio' | 'mono' | 'warm' | 'cool';

export interface VideoEffectsConfig {
  backgroundEffect: BackgroundBlurEffect;
  videoEffect: VideoColorEffect;
  maxWidth?: number;
  maxHeight?: number;
  fps?: number;
}

function getToneCssFilter(videoEffect: VideoColorEffect): string {
  switch (videoEffect) {
    case 'studio':
      return 'brightness(1.08) contrast(1.08) saturate(1.06)';
    case 'mono':
      return 'grayscale(1) contrast(1.12) brightness(1.02)';
    case 'warm':
      return 'sepia(0.22) saturate(1.18) brightness(1.03)';
    case 'cool':
      return 'hue-rotate(12deg) saturate(0.95) brightness(1.02) contrast(1.06)';
    default:
      return '';
  }
}

function getEvenDimension(value: number, fallback: number): number {
  const rounded = Math.round(value || fallback);
  const clamped = Math.max(2, rounded);
  return clamped % 2 === 0 ? clamped : clamped - 1;
}

/**
 * Real-time offscreen Canvas video processor.
 * Bakes blur and tone effects directly into a live MediaStreamTrack via canvas.captureStream()
 * so remote WebRTC participants see all active video effects on their screens.
 */
export class VideoEffectProcessor {
  private sourceVideo: HTMLVideoElement | null = null;
  private currentInputTrack: MediaStreamTrack | null = null;

  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private sharpCanvas: HTMLCanvasElement | null = null;
  private sharpCtx: CanvasRenderingContext2D | null = null;
  private fallbackBlurCanvas: HTMLCanvasElement | null = null;
  private fallbackBlurCtx: CanvasRenderingContext2D | null = null;

  private outputStream: MediaStream | null = null;
  private outputTrack: MediaStreamTrack | null = null;
  private timerId: number | null = null;
  private rafId: number | null = null;
  private isRunning = false;

  private config: VideoEffectsConfig = {
    backgroundEffect: 'none',
    videoEffect: 'none',
    maxWidth: 1280,
    maxHeight: 720,
    fps: 30,
  };

  public static isSupported(): boolean {
    if (typeof document === 'undefined') return false;
    const testCanvas = document.createElement('canvas');
    return typeof (testCanvas as any).captureStream === 'function';
  }

  public isActive(): boolean {
    return Boolean(
      this.isRunning &&
        this.outputTrack &&
        this.outputTrack.readyState === 'live'
    );
  }

  public getOutputTrack(): MediaStreamTrack | null {
    return this.isActive() ? this.outputTrack : null;
  }

  public updateConfig(nextConfig: VideoEffectsConfig): void {
    this.config = {
      ...this.config,
      ...nextConfig,
    };
  }

  public async start(
    inputTrack: MediaStreamTrack,
    config: VideoEffectsConfig
  ): Promise<MediaStreamTrack> {
    this.updateConfig(config);

    // If already running with a live output track, update input track seamlessly if changed
    if (this.isActive() && this.outputTrack) {
      if (this.currentInputTrack !== inputTrack) {
        this.attachInputTrack(inputTrack);
      }
      return this.outputTrack;
    }

    this.stop();
    this.isRunning = true;

    const settings = inputTrack.getSettings?.() || {};
    const maxW = this.config.maxWidth || 1280;
    const maxH = this.config.maxHeight || 720;
    const rawW = settings.width || 640;
    const rawH = settings.height || 360;
    const scale = Math.min(1, maxW / rawW, maxH / rawH);
    const initialW = getEvenDimension(rawW * scale, 640);
    const initialH = getEvenDimension(rawH * scale, 360);

    const canvas = document.createElement('canvas');
    canvas.width = initialW;
    canvas.height = initialH;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      this.stop();
      throw new Error('2D canvas context unavailable for video effects');
    }

    this.canvas = canvas;
    this.ctx = ctx;

    // Attach hidden 2x2 video element to body so Chrome/Safari never suspend decoding
    const video = document.createElement('video');
    video.muted = true;
    video.playsInline = true;
    video.autoplay = true;
    video.setAttribute('aria-hidden', 'true');
    video.style.position = 'fixed';
    video.style.width = '2px';
    video.style.height = '2px';
    video.style.opacity = '0.001';
    video.style.pointerEvents = 'none';
    video.style.top = '-20px';
    video.style.left = '-20px';
    video.style.zIndex = '-1';
    document.body.appendChild(video);
    this.sourceVideo = video;

    this.attachInputTrack(inputTrack);

    const fps = this.config.fps || 30;
    const capturedStream: MediaStream = (canvas as any).captureStream(fps);
    const capturedTrack = capturedStream.getVideoTracks()[0];
    if (!capturedTrack) {
      this.stop();
      throw new Error('Canvas captureStream did not produce a video track');
    }
    capturedTrack.enabled = true;
    this.outputStream = capturedStream;
    this.outputTrack = capturedTrack;

    this.startRenderLoop();
    return capturedTrack;
  }

  private attachInputTrack(inputTrack: MediaStreamTrack): void {
    this.currentInputTrack = inputTrack;
    const stream = new MediaStream([inputTrack]);

    if (this.sourceVideo) {
      this.sourceVideo.srcObject = stream;
      this.sourceVideo.play().catch(() => {});
    }
  }

  private syncCanvasDimensions(videoWidth: number, videoHeight: number): void {
    if (!this.canvas || videoWidth <= 0 || videoHeight <= 0) return;
    const maxW = this.config.maxWidth || 1280;
    const maxH = this.config.maxHeight || 720;
    const scale = Math.min(1, maxW / videoWidth, maxH / videoHeight);
    const targetW = getEvenDimension(videoWidth * scale, 640);
    const targetH = getEvenDimension(videoHeight * scale, 360);

    if (this.canvas.width !== targetW || this.canvas.height !== targetH) {
      this.canvas.width = targetW;
      this.canvas.height = targetH;
      if (this.sharpCanvas) {
        this.sharpCanvas.width = targetW;
        this.sharpCanvas.height = targetH;
      }
    }
  }

  private drawBlurredFrame(
    targetCtx: CanvasRenderingContext2D,
    video: HTMLVideoElement,
    width: number,
    height: number,
    blurPx: number,
    toneFilter: string
  ): void {
    const supportsCssFilter = typeof targetCtx.filter === 'string';
    if (supportsCssFilter) {
      const pad = Math.ceil(blurPx * 1.4);
      targetCtx.save();
      targetCtx.filter = [toneFilter, `blur(${blurPx}px)`].filter(Boolean).join(' ');
      targetCtx.drawImage(video, -pad, -pad, width + pad * 2, height + pad * 2);
      targetCtx.restore();
      return;
    }

    // Fallback box-like blur via downscale/upscale if ctx.filter is unsupported
    if (!this.fallbackBlurCanvas) {
      this.fallbackBlurCanvas = document.createElement('canvas');
      this.fallbackBlurCtx = this.fallbackBlurCanvas.getContext('2d');
    }
    const factor = Math.max(4, Math.round(blurPx * 1.2));
    const smallW = Math.max(16, Math.round(width / factor));
    const smallH = Math.max(12, Math.round(height / factor));
    if (this.fallbackBlurCanvas.width !== smallW || this.fallbackBlurCanvas.height !== smallH) {
      this.fallbackBlurCanvas.width = smallW;
      this.fallbackBlurCanvas.height = smallH;
    }
    if (this.fallbackBlurCtx) {
      this.fallbackBlurCtx.drawImage(video, 0, 0, smallW, smallH);
      targetCtx.save();
      targetCtx.imageSmoothingEnabled = true;
      targetCtx.drawImage(this.fallbackBlurCanvas, 0, 0, smallW, smallH, 0, 0, width, height);
      targetCtx.restore();
    } else {
      targetCtx.drawImage(video, 0, 0, width, height);
    }
  }

  private renderFrame = (): void => {
    if (!this.isRunning || !this.canvas || !this.ctx || !this.sourceVideo) return;

    const video = this.sourceVideo;
    const ctx = this.ctx;

    if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
      this.syncCanvasDimensions(video.videoWidth, video.videoHeight);
      const width = this.canvas.width;
      const height = this.canvas.height;
      const { backgroundEffect, videoEffect } = this.config;
      const toneFilter = getToneCssFilter(videoEffect);
      const supportsCssFilter = typeof ctx.filter === 'string';

      if (backgroundEffect === 'blur-light') {
        this.drawBlurredFrame(ctx, video, width, height, 6, toneFilter);
      } else if (backgroundEffect === 'blur-heavy') {
        this.drawBlurredFrame(ctx, video, width, height, 15, toneFilter);
      } else if (backgroundEffect === 'blur-focus') {
        // 1. Draw softly blurred background
        this.drawBlurredFrame(ctx, video, width, height, 12, toneFilter);

        // 2. Prepare sharp center portrait layer
        if (!this.sharpCanvas) {
          this.sharpCanvas = document.createElement('canvas');
          this.sharpCtx = this.sharpCanvas.getContext('2d');
        }
        if (this.sharpCanvas && this.sharpCtx) {
          if (this.sharpCanvas.width !== width || this.sharpCanvas.height !== height) {
            this.sharpCanvas.width = width;
            this.sharpCanvas.height = height;
          }
          const sCtx = this.sharpCtx;
          sCtx.save();
          sCtx.globalCompositeOperation = 'source-over';
          sCtx.clearRect(0, 0, width, height);
          if (supportsCssFilter && toneFilter) {
            sCtx.filter = toneFilter;
          }
          sCtx.drawImage(video, 0, 0, width, height);
          sCtx.filter = 'none';

          // Radial elliptical feather mask so center stays crisp while outer surroundings blur smoothly
          sCtx.globalCompositeOperation = 'destination-in';
          const cx = width * 0.5;
          const cy = height * 0.46;
          const minDim = Math.min(width, height);
          sCtx.save();
          sCtx.translate(cx, cy);
          sCtx.scale(0.95, 1.2);
          const innerR = minDim * 0.23;
          const outerR = minDim * 0.49;
          const grad = sCtx.createRadialGradient(0, 0, innerR, 0, 0, outerR);
          grad.addColorStop(0, 'rgba(0,0,0,1)');
          grad.addColorStop(0.6, 'rgba(0,0,0,0.85)');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          sCtx.fillStyle = grad;
          sCtx.fillRect(-width, -height, width * 2, height * 2);
          sCtx.restore();
          sCtx.restore();

          ctx.drawImage(this.sharpCanvas, 0, 0, width, height);
        }
      } else {
        // No blur, only tone/filter effect
        ctx.save();
        if (supportsCssFilter && toneFilter) {
          ctx.filter = toneFilter;
        }
        ctx.drawImage(video, 0, 0, width, height);
        ctx.restore();
      }

      // Subtle vignette finishing touch for studio preset
      if (videoEffect === 'studio') {
        ctx.save();
        const cx = width * 0.5;
        const cy = height * 0.5;
        const outer = Math.max(width, height) * 0.72;
        const vignette = ctx.createRadialGradient(cx, cy, outer * 0.45, cx, cy, outer);
        vignette.addColorStop(0, 'rgba(0,0,0,0)');
        vignette.addColorStop(1, 'rgba(0,0,0,0.22)');
        ctx.fillStyle = vignette;
        ctx.fillRect(0, 0, width, height);
        ctx.restore();
      }
    }
  };

  private startRenderLoop(): void {
    const scheduleNext = () => {
      if (!this.isRunning) return;
      const fps = Math.max(10, Math.min(30, this.config.fps || 30));
      const intervalMs = Math.round(1000 / fps);

      // Use timer + rAF hybrid so frames keep pumping even if the sender switches tabs
      if (typeof document !== 'undefined' && document.hidden) {
        this.timerId = window.setTimeout(() => {
          this.timerId = null;
          this.renderFrame();
          scheduleNext();
        }, intervalMs);
      } else {
        this.rafId = window.requestAnimationFrame(() => {
          this.rafId = null;
          this.renderFrame();
          this.timerId = window.setTimeout(() => {
            this.timerId = null;
            scheduleNext();
          }, Math.max(0, intervalMs - 16));
        });
      }
    };

    this.renderFrame();
    scheduleNext();
  }

  public stop(): void {
    this.isRunning = false;
    if (this.timerId !== null) {
      window.clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.outputTrack) {
      try {
        this.outputTrack.stop();
      } catch {}
      this.outputTrack = null;
    }
    if (this.outputStream) {
      try {
        this.outputStream.getTracks().forEach((t) => {
          try {
            t.stop();
          } catch {}
        });
      } catch {}
      this.outputStream = null;
    }
    if (this.sourceVideo) {
      try {
        this.sourceVideo.pause();
        this.sourceVideo.srcObject = null;
        this.sourceVideo.remove();
      } catch {}
      this.sourceVideo = null;
    }
    this.currentInputTrack = null;
    this.canvas = null;
    this.ctx = null;
    this.sharpCanvas = null;
    this.sharpCtx = null;
    this.fallbackBlurCanvas = null;
    this.fallbackBlurCtx = null;
  }
}
