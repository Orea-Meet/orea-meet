import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/use-install';

export const PWAInstallButton: React.FC<{ className?: string }> = ({ className = '' }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        id="btn-pwa-install"
        type="button"
        onClick={() => void install()}
        className={`flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/90 dark:bg-[#141418]/90 hover:bg-white dark:hover:bg-[#1d1d23] border border-black/10 dark:border-white/15 text-black dark:text-white text-xs font-medium transition-colors shadow-sm cursor-pointer whitespace-nowrap shrink-0 ${className}`}
        title="Install Orea Meet app"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Install App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          id="btn-pwa-install-ios"
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className={`flex items-center gap-1.5 px-3 py-2 rounded-full bg-white/90 dark:bg-[#141418]/90 hover:bg-white dark:hover:bg-[#1d1d23] border border-black/10 dark:border-white/15 text-black dark:text-white text-xs font-medium transition-colors shadow-sm cursor-pointer whitespace-nowrap shrink-0 ${className}`}
          title="Install Orea Meet on iOS"
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          <span>Install App</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 pointer-events-auto">
            <div className="w-full max-w-sm rounded-2xl bg-white dark:bg-[#141418] border border-black/10 dark:border-white/15 p-6 shadow-2xl text-left">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-base font-semibold text-black dark:text-white">Install Orea Meet</h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="p-1.5 rounded-full hover:bg-black/5 dark:hover:bg-white/10 text-black/60 dark:text-white/60 cursor-pointer"
                  aria-label="Close"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <ol className="space-y-2 text-sm text-black/75 dark:text-white/75 leading-relaxed">
                <li className="flex items-center gap-2">
                  <span>1. Tap the</span>
                  <Share className="w-4 h-4 inline text-black dark:text-white shrink-0" />
                  <strong className="text-black dark:text-white">Share</strong>
                  <span>button in Safari.</span>
                </li>
                <li>
                  2. Scroll down and tap <strong className="text-black dark:text-white">Add to Home Screen</strong>.
                </li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full rounded-xl bg-black text-white dark:bg-white dark:text-black py-2.5 text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
              >
                Got it
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
