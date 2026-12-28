import { useState, useEffect, useCallback, type MouseEvent } from 'react';
import { flushSync } from 'react-dom';

export type Theme = 'dark' | 'light';

export type ThemeTransitionOrigin =
  | MouseEvent<HTMLElement>
  | HTMLElement
  | { clientX: number; clientY: number }
  | { x: number; y: number }
  | null
  | undefined;

interface ViewTransitionHandle {
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition?: () => void;
}

let activeThemeTransition: ViewTransitionHandle | null = null;
let activeRippleCleanup: (() => void) | null = null;

function isValidTheme(value: unknown): value is Theme {
  return value === 'dark' || value === 'light';
}

export function getStoredTheme(): Theme {
  if (typeof window === 'undefined') return 'light';
  const saved = localStorage.getItem('orea_theme');
  return saved === 'dark' ? 'dark' : 'light';
}

export function applyTheme(theme: Theme) {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  root.classList.remove('theme-liquid');
  if (theme === 'dark') {
    root.classList.add('dark');
    root.classList.remove('light');
    root.style.colorScheme = 'dark';
  } else {
    root.classList.add('light');
    root.classList.remove('dark');
    root.style.colorScheme = 'light';
  }

  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) {
    meta.setAttribute('content', theme === 'dark' ? '#060A11' : '#F5F5F7');
  }

  localStorage.setItem('orea_theme', theme);
  window.dispatchEvent(new CustomEvent('orea_theme_change', { detail: theme }));
}

function resolveOriginPoint(origin?: ThemeTransitionOrigin): { x: number; y: number } {
  if (typeof window === 'undefined') return { x: 0, y: 0 };

  const fromElement = (el: HTMLElement) => {
    const rect = el.getBoundingClientRect();
    if (rect.width > 0 || rect.height > 0) {
      return {
        x: rect.left + rect.width / 2,
        y: rect.top + rect.height / 2,
      };
    }
    return null;
  };

  if (origin) {
    if (typeof HTMLElement !== 'undefined' && origin instanceof HTMLElement) {
      const point = fromElement(origin);
      if (point) return point;
    }

    if (typeof origin === 'object' && 'currentTarget' in origin) {
      const target = origin.currentTarget;
      if (typeof HTMLElement !== 'undefined' && target instanceof HTMLElement) {
        const point = fromElement(target);
        if (point) return point;
      }
      if ('clientX' in origin && 'clientY' in origin && (origin.clientX > 0 || origin.clientY > 0)) {
        return { x: origin.clientX, y: origin.clientY };
      }
    }

    if (typeof origin === 'object' && 'x' in origin && 'y' in origin) {
      return { x: origin.x, y: origin.y };
    }

    if (typeof origin === 'object' && 'clientX' in origin && 'clientY' in origin) {
      return { x: origin.clientX, y: origin.clientY };
    }
  }

  const toggleBtn = typeof document !== 'undefined' ? document.getElementById('btn-theme-toggle') : null;
  if (toggleBtn) {
    const point = fromElement(toggleBtn);
    if (point) return point;
  }

  return { x: window.innerWidth - 40, y: 36 };
}

/**
 * Spawns a single lightweight 160px GPU-composited radial liquid sheen
 * scaled outward from the click origin. Avoids multi-megapixel box-shadow
 * layers and CSS blur filters so transitions stay locked at 60/120fps.
 */
function spawnLiquidSheen(x: number, y: number, maxRadius: number, targetTheme: Theme) {
  if (typeof document === 'undefined' || !document.body) return;

  if (activeRippleCleanup) {
    activeRippleCleanup();
    activeRippleCleanup = null;
  }

  const baseSize = 160;
  const targetScale = (maxRadius * 2.15) / baseSize;

  const halo = document.createElement('div');
  halo.className = 'liquid-ripple-ring';
  halo.style.left = `${x}px`;
  halo.style.top = `${y}px`;
  halo.style.width = `${baseSize}px`;
  halo.style.height = `${baseSize}px`;

  if (targetTheme === 'light') {
    halo.style.background =
      'radial-gradient(circle, transparent 58%, rgba(255, 255, 255, 0.34) 76%, rgba(24, 30, 42, 0.14) 88%, transparent 100%)';
  } else {
    halo.style.background =
      'radial-gradient(circle, transparent 58%, rgba(186, 224, 255, 0.24) 76%, rgba(148, 200, 248, 0.1) 88%, transparent 100%)';
  }

  document.body.appendChild(halo);

  const anim = halo.animate(
    [
      { transform: 'translate3d(-50%, -50%, 0) scale(0.08)', opacity: 0.9 },
      { transform: `translate3d(-50%, -50%, 0) scale(${(targetScale * 0.55).toFixed(3)})`, opacity: 0.6, offset: 0.48 },
      { transform: `translate3d(-50%, -50%, 0) scale(${targetScale.toFixed(3)})`, opacity: 0 },
    ],
    {
      duration: 1080,
      easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
      fill: 'forwards',
    }
  );

  let removed = false;
  const cleanup = () => {
    if (removed) return;
    removed = true;
    try {
      anim.cancel();
    } catch {
      // Ignore already-finished animation
    }
    try {
      halo.remove();
    } catch {
      // Ignore already-removed node
    }
    if (activeRippleCleanup === cleanup) {
      activeRippleCleanup = null;
    }
  };

  activeRippleCleanup = cleanup;
  anim.onfinish = () => {
    removed = true;
    try {
      halo.remove();
    } catch {}
    if (activeRippleCleanup === cleanup) {
      activeRippleCleanup = null;
    }
  };
  window.setTimeout(cleanup, 1250);
}

export function useThemeState(): [
  Theme,
  (origin?: ThemeTransitionOrigin) => void,
  (nextTheme: Theme, origin?: ThemeTransitionOrigin) => void
] {
  const [theme, setThemeState] = useState<Theme>(() => getStoredTheme());

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  useEffect(() => {
    const handleThemeChange = (e: Event) => {
      const customEv = e as CustomEvent<Theme>;
      if (customEv.detail && isValidTheme(customEv.detail)) {
        setThemeState(customEv.detail);
      }
    };
    window.addEventListener('orea_theme_change', handleThemeChange);
    return () => window.removeEventListener('orea_theme_change', handleThemeChange);
  }, []);

  const setThemeWithTransition = useCallback((nextTheme: Theme, origin?: ThemeTransitionOrigin) => {
    if (nextTheme === getStoredTheme() && document.documentElement.classList.contains(nextTheme)) {
      return;
    }

    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const docWithVT =
      typeof document !== 'undefined'
        ? (document as Document & {
            startViewTransition?: (cb: () => void | Promise<void>) => ViewTransitionHandle;
          })
        : null;

    if (prefersReducedMotion) {
      setThemeState(nextTheme);
      applyTheme(nextTheme);
      return;
    }

    const { x, y } = resolveOriginPoint(origin);
    const maxRadius = Math.hypot(
      Math.max(x, window.innerWidth - x),
      Math.max(y, window.innerHeight - y)
    );

    if (!docWithVT?.startViewTransition) {
      spawnLiquidSheen(x, y, maxRadius, nextTheme);
      setThemeState(nextTheme);
      applyTheme(nextTheme);
      return;
    }

    if (activeThemeTransition) {
      try {
        activeThemeTransition.skipTransition?.();
      } catch {
        // Ignore already-finished transition
      }
      activeThemeTransition = null;
    }

    const root = document.documentElement;
    root.classList.add('theme-revealing');

    let transition: ViewTransitionHandle;
    try {
      transition = docWithVT.startViewTransition(() => {
        flushSync(() => {
          setThemeState(nextTheme);
          applyTheme(nextTheme);
        });
      });
    } catch {
      root.classList.remove('theme-revealing');
      setThemeState(nextTheme);
      applyTheme(nextTheme);
      return;
    }

    activeThemeTransition = transition;

    transition.ready
      .then(() => {
        // Launch sheen and GPU circle clip together on the exact same frame
        spawnLiquidSheen(x, y, maxRadius, nextTheme);
        root.animate(
          {
            clipPath: [
              `circle(0px at ${x}px ${y}px)`,
              `circle(${Math.ceil(maxRadius)}px at ${x}px ${y}px)`,
            ],
          },
          {
            duration: 1050,
            easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
            fill: 'both',
            pseudoElement: '::view-transition-new(root)',
          }
        );
      })
      .catch(() => {
        root.classList.remove('theme-revealing');
      });

    transition.finished
      .catch(() => {})
      .finally(() => {
        if (activeThemeTransition === transition) {
          activeThemeTransition = null;
        }
        root.classList.remove('theme-revealing');
      });
  }, []);

  const toggleTheme = useCallback(
    (origin?: ThemeTransitionOrigin) => {
      setThemeWithTransition(theme === 'dark' ? 'light' : 'dark', origin);
    },
    [setThemeWithTransition, theme]
  );

  return [theme, toggleTheme, setThemeWithTransition];
}
