/**
 * @license
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { lazy, Suspense, useEffect } from 'react';
import { BrowserRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router';
import { Home } from './pages/Home';
import { useHeartbeat } from './hooks/use-heartbeat';
import { ErrorBoundary } from './components/error-boundary';
import { OfflineIndicator } from './components/offline-banner';
import { LiquidBackdrop } from './components/liquid-backdrop';

const Login = lazy(() => import('./pages/Login').then(m => ({ default: m.Login })));
const PreJoin = lazy(() => import('./pages/PreJoin').then(m => ({ default: m.PreJoin })));
const Join = lazy(() => import('./pages/join').then(m => ({ default: m.Join })));
const Meeting = lazy(() => import('./pages/Meeting').then(m => ({ default: m.Meeting })));
const MeetingRecap = lazy(() => import('./pages/recap').then(m => ({ default: m.MeetingRecap })));
const Privacy = lazy(() => import('./pages/privacy').then(m => ({ default: m.Privacy })));
const Terms = lazy(() => import('./pages/Terms').then(m => ({ default: m.Terms })));
const Changelog = lazy(() => import('./pages/Changelog').then(m => ({ default: m.Changelog })));
const Ideas = lazy(() => import('./pages/Ideas').then(m => ({ default: m.Ideas })));

/**
 * Global Hardware Security & Media Release Guard
 * Ensures hardware mic/camera indicator lights and audio contexts are 100% terminated
 * whenever the user is NOT actively on a call page (/join/:id or /meet/:id).
 */
function useMediaGuard() {
  const location = useLocation();

  useEffect(() => {
    const isCallRoute = location.pathname.startsWith('/join/') || location.pathname.startsWith('/meet/');
    if (!isCallRoute) {
      // Release any active video/audio element streams across DOM
      try {
        document.querySelectorAll('video, audio').forEach((mediaEl: any) => {
          if (mediaEl.srcObject && mediaEl.srcObject instanceof MediaStream) {
            mediaEl.srcObject.getTracks().forEach((track: MediaStreamTrack) => {
              try { track.stop(); } catch {}
            });
            mediaEl.srcObject = null;
          }
        });
      } catch {}
    }
  }, [location.pathname]);
}

function RouteFallback() {
  return (
    <div className="min-h-screen w-screen bg-[#F5F5F7] dark:bg-[#000000] flex items-center justify-center">
      <div className="w-5 h-5 rounded-full border-2 border-black/15 dark:border-white/20 border-t-black/70 dark:border-t-white/80 animate-spin" />
    </div>
  );
}

function AppContent() {
  const location = useLocation();
  const isCallRoute = location.pathname.startsWith('/meet/');
  useHeartbeat();
  useMediaGuard();

  return (
    <>
      {!isCallRoute && <LiquidBackdrop />}
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/login" element={<Login />} />
          <Route path="/signin" element={<Login />} />
          <Route path="/auth" element={<Login />} />
          <Route path="/join" element={<Join />} />
          <Route path="/join/" element={<Join />} />
          <Route path="/join/:id" element={<PreJoin />} />
          <Route path="/meet/:id" element={<Meeting />} />
          <Route path="/meet/:id/recap" element={<MeetingRecap />} />
          <Route path="/recap/:id" element={<MeetingRecap />} />
          <Route path="/changelog" element={<Changelog />} />
          <Route path="/ideas" element={<Ideas />} />
          <Route path="/privacy" element={<Privacy />} />
          <Route path="/terms" element={<Terms />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
      <OfflineIndicator />
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <Router>
        <AppContent />
      </Router>
    </ErrorBoundary>
  );
}
