import { useEffect, useState } from 'react';
import { getStoredTheme, type Theme } from '../utils/theme';

/**
 * Ambient liquid caustic backdrop rendered behind non-call routes in Dark theme.
 * Uses pure radial gradients (zero heavy CSS blur filters) so GPU compositing
 * stays silky smooth during theme transitions and scrolling.
 */
export function LiquidBackdrop() {
  const [theme, setTheme] = useState<Theme>(() => getStoredTheme());

  useEffect(() => {
    const sync = (e: Event) => {
      const ev = e as CustomEvent<Theme>;
      if (ev.detail === 'dark' || ev.detail === 'light') {
        setTheme(ev.detail);
      } else {
        setTheme(getStoredTheme());
      }
    };
    window.addEventListener('orea_theme_change', sync);
    return () => window.removeEventListener('orea_theme_change', sync);
  }, []);

  const isDark = theme === 'dark';

  return (
    <div
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none overflow-hidden select-none"
      style={{
        opacity: isDark ? 1 : 0,
        visibility: isDark ? 'visible' : 'hidden',
        background:
          'radial-gradient(120% 85% at 50% 0%, #0d1726 0%, #070c14 52%, #04070c 100%)',
      }}
    >
      {/* Pure multi-stop Gaussian-like radial gradients (no expensive filter: blur pass) */}
      <div
        className="liquid-orb-a absolute -top-[28%] -left-[20%] w-[78vw] h-[78vw] max-w-[960px] max-h-[960px] rounded-full"
        style={{
          background:
            'radial-gradient(circle at 44% 44%, rgba(164, 206, 245, 0.2) 0%, rgba(120, 162, 210, 0.1) 28%, rgba(84, 120, 168, 0.03) 54%, transparent 74%)',
          willChange: 'transform, opacity',
        }}
      />
      <div
        className="liquid-orb-b absolute top-[12%] -right-[24%] w-[72vw] h-[72vw] max-w-[880px] max-h-[880px] rounded-full"
        style={{
          background:
            'radial-gradient(circle at 54% 48%, rgba(196, 224, 250, 0.15) 0%, rgba(132, 168, 212, 0.075) 30%, rgba(92, 126, 170, 0.025) 56%, transparent 76%)',
          willChange: 'transform, opacity',
        }}
      />
      <div
        className="liquid-orb-c absolute -bottom-[32%] left-[16%] w-[76vw] h-[76vw] max-w-[920px] max-h-[920px] rounded-full"
        style={{
          background:
            'radial-gradient(circle at 50% 50%, rgba(140, 184, 226, 0.15) 0%, rgba(98, 134, 178, 0.07) 30%, rgba(68, 96, 136, 0.02) 56%, transparent 76%)',
          willChange: 'transform, opacity',
        }}
      />
      <div
        className="absolute inset-0 opacity-45"
        style={{
          background:
            'linear-gradient(125deg, rgba(220, 238, 255, 0.04) 0%, transparent 38%, rgba(180, 214, 248, 0.03) 68%, transparent 100%)',
        }}
      />
    </div>
  );
}
