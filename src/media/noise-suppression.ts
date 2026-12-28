export type NoiseSuppressionLevel = 'high' | 'medium' | 'low' | 'off';

export interface NoiseSuppressionPipeline {
  track: MediaStreamTrack;
  isWorkletActive: boolean;
  updateSettings: (voiceIsolation: boolean, level: NoiseSuppressionLevel) => void;
  destroy: () => void;
}

function getIntensity(voiceIsolation: boolean, level: NoiseSuppressionLevel): number {
  if (!voiceIsolation && level === 'off') return 0;
  const base =
    level === 'high'
      ? 0.9
      : level === 'medium'
      ? 0.65
      : level === 'low'
      ? 0.35
      : 0;
  return voiceIsolation ? Math.max(base, 0.78) : base;
}

export async function createNoiseSuppressedAudioPipeline(
  rawTrack: MediaStreamTrack,
  options: { voiceIsolation: boolean; level: NoiseSuppressionLevel }
): Promise<NoiseSuppressionPipeline> {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext || (window as any).webkitAudioContext
      : null;

  if (
    !AudioCtx ||
    typeof AudioWorkletNode === 'undefined' ||
    rawTrack.kind !== 'audio' ||
    rawTrack.readyState !== 'live'
  ) {
    return {
      track: rawTrack,
      isWorkletActive: false,
      updateSettings: () => {},
      destroy: () => {}
    };
  }

  let ctx: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let dest: MediaStreamAudioDestinationNode | null = null;
  let outTrack: MediaStreamTrack | null = null;

  try {
    ctx = new AudioCtx({ latencyHint: 'interactive' });
    if (ctx.state === 'suspended') {
      await ctx.resume().catch(() => {});
    }
    await ctx.audioWorklet.addModule('/worklets/noise-suppressor.js');

    const inStream = new MediaStream([rawTrack]);
    source = ctx.createMediaStreamSource(inStream);
    workletNode = new AudioWorkletNode(ctx, 'orea-noise-suppressor', {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [1]
    });
    dest = ctx.createMediaStreamDestination();

    const intensity = getIntensity(options.voiceIsolation, options.level);
    workletNode.port.postMessage({
      enabled: intensity > 0,
      intensity
    });

    source.connect(workletNode);
    workletNode.connect(dest);

    outTrack = dest.stream.getAudioTracks()[0] || null;
    if (!outTrack) {
      throw new Error('Destination stream did not expose an audio track');
    }
    outTrack.enabled = rawTrack.enabled;

    return {
      track: outTrack,
      isWorkletActive: true,
      updateSettings: (voiceIsolation: boolean, level: NoiseSuppressionLevel) => {
        if (!workletNode) return;
        const nextIntensity = getIntensity(voiceIsolation, level);
        workletNode.port.postMessage({
          enabled: nextIntensity > 0,
          intensity: nextIntensity
        });
      },
      destroy: () => {
        try { outTrack?.stop(); } catch {}
        try { source?.disconnect(); } catch {}
        try { workletNode?.disconnect(); } catch {}
        try { dest?.disconnect(); } catch {}
        if (ctx && ctx.state !== 'closed') {
          ctx.close().catch(() => {});
        }
        ctx = null;
        source = null;
        workletNode = null;
        dest = null;
      }
    };
  } catch (err) {
    console.warn('[AudioWorklet] Falling back to raw microphone track:', err);
    try { source?.disconnect(); } catch {}
    try { workletNode?.disconnect(); } catch {}
    try { dest?.disconnect(); } catch {}
    if (ctx && ctx.state !== 'closed') {
      ctx.close().catch(() => {});
    }
    return {
      track: rawTrack,
      isWorkletActive: false,
      updateSettings: () => {},
      destroy: () => {}
    };
  }
}
