import { afterEach, describe, expect, it, vi } from 'vitest';
import { getMediaUnavailableMessage } from '../src/media/local-media';

describe('media access guidance', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('explains the HTTPS requirement on an insecure LAN origin', () => {
    vi.stubGlobal('window', { isSecureContext: false });

    expect(getMediaUnavailableMessage()).toContain('require HTTPS on LAN devices');
  });

  it('gives browser support and permission guidance in a secure context', () => {
    vi.stubGlobal('window', { isSecureContext: true });

    expect(getMediaUnavailableMessage()).toContain('Check browser support and site permissions');
  });
});
