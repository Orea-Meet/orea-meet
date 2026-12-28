/**
 * Utility functions for auto-detecting application URL and generating join links.
 * Works seamlessly across custom domains (e.g. https://orea.xps-global.site),
 * cloud preview/dev environments (https://<app_url>), and local development.
 */

function getAppOrigin(): string {
  if (typeof window !== 'undefined' && window.location) {
    const origin = window.location.origin;
    if (origin && origin !== 'null' && origin !== 'about:blank') {
      return origin;
    }
    if (window.location.protocol && window.location.host) {
      return `${window.location.protocol}//${window.location.host}`;
    }
  }
  return 'https://orea.xps-global.site';
}

export function getAppHost(): string {
  if (typeof window !== 'undefined' && window.location && window.location.host) {
    return window.location.host;
  }
  return 'orea.xps-global.site';
}

/**
 * Returns the auto-detected join URL for a given meeting ID or base join path.
 * Examples:
 *   getJoinUrl('849201') => "https://<app_url>/join/849201" (or "https://orea.xps-global.site/join/849201")
 *   getJoinUrl()         => "https://<app_url>/join/"
 */
export function getJoinUrl(meetingId?: string): string {
  const origin = getAppOrigin();
  if (!meetingId) {
    return `${origin}/join/`;
  }
  return `${origin}/join/${meetingId}`;
}

/**
 * Returns the clean display text for a join URL without protocol.
 * Examples:
 *   getJoinDisplay('849201') => "<app_host>/join/849201" (or "orea.xps-global.site/join/849201")
 *   getJoinDisplay()         => "<app_host>/join/"
 */
export function getJoinDisplay(meetingId?: string): string {
  const host = getAppHost();
  if (!meetingId) {
    return `${host}/join/`;
  }
  return `${host}/join/${meetingId}`;
}

/**
 * Copies arbitrary text to the clipboard using Clipboard API with a DOM fallback for restricted iframes.
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Clipboard API may be restricted in sandbox iframe, fallback below
  }

  try {
    const el = document.createElement('textarea');
    el.value = text;
    el.setAttribute('readonly', '');
    el.style.position = 'fixed';
    el.style.opacity = '0';
    document.body.appendChild(el);
    el.focus();
    el.select();
    const success = document.execCommand('copy');
    document.body.removeChild(el);
    return success;
  } catch {
    return false;
  }
}

/**
 * Copies the auto-detected meeting join link to the user's clipboard.
 * Supports modern Clipboard API with fallback for restricted iframes.
 */
export async function copyMeetingInvite(meetingId: string): Promise<boolean> {
  return copyText(getJoinUrl(meetingId));
}
