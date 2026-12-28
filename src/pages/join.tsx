import React, { useState, useEffect } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import { Hash, Lock, ArrowRight, ArrowLeft, AlertCircle } from 'lucide-react';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/theme-toggle';
import { api } from '../lib/api';
import { setPendingMeetingPassword } from '../utils/session';

export function Join() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const [inputVal, setInputVal] = useState('');
  const [passwordVal, setPasswordVal] = useState('');
  const [requiresPassword, setRequiresPassword] = useState(false);
  const [checkedCode, setCheckedCode] = useState<string | null>(null);
  const [isChecking, setIsChecking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Auto-redirect or load initial error param if redirected from failed direct access
  useEffect(() => {
    const errParam = searchParams.get('err');
    if (errParam) {
      setError(errParam);
    }
    const directCode = searchParams.get('id') || searchParams.get('code') || searchParams.get('m');
    if (directCode) {
      const clean = directCode.trim().replace(/[^a-zA-Z0-9_-]/g, '');
      if (clean) {
        setInputVal(clean);
        api.checkMeeting(clean).then((check) => {
          if (check.exists && check.requiresPassword) {
            setRequiresPassword(true);
            setCheckedCode(clean);
          }
        }).catch(() => {});
      }
    }
  }, [searchParams]);

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setInputVal(e.target.value);
    if (requiresPassword) {
      setRequiresPassword(false);
      setCheckedCode(null);
      setPasswordVal('');
    }
  };

  const handlePasswordChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    setError(null);
    setPasswordVal(e.target.value);
  };

  const extractCode = (raw: string) => {
    const trimmed = raw.trim();
    if (trimmed.includes('/join/') || trimmed.includes('/meet/')) {
      const match = trimmed.match(/\/(join|meet)\/([a-zA-Z0-9_-]+)/);
      if (match && match[2]) return match[2];
    }
    return trimmed.replace(/[\s-]/g, '');
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const raw = inputVal.trim();
    if (!raw) {
      setError('Please enter a 6-digit meeting code or invite link.');
      return;
    }

    const cleanCode = extractCode(raw);
    if (!cleanCode || cleanCode.length < 3) {
      setError('Please enter a valid meeting code.');
      return;
    }

    // Step 2: If password required and already shown, verify password
    if (requiresPassword) {
      if (!passwordVal.trim()) {
        setError('Please enter the meeting password.');
        return;
      }
      setIsChecking(true);
      try {
        const target = checkedCode || cleanCode;
        const res = await api.verifyMeetingPassword(target, passwordVal.trim());
        if (res.valid) {
          const trimmedPw = passwordVal.trim();
          setPendingMeetingPassword(target, trimmedPw);
          navigate(`/join/${target}`, { state: { pw: trimmedPw } });
        } else {
          setError(res.error || 'Incorrect meeting password.');
        }
      } catch (err: any) {
        setError(err?.message || 'Failed to verify password.');
      } finally {
        setIsChecking(false);
      }
      return;
    }

    // Step 1: Check room existence inline
    setIsChecking(true);
    try {
      const check = await api.checkMeeting(cleanCode);
      if (!check.exists) {
        setError(check.error || 'The meeting code does not exist or has expired.');
        return;
      }
      if (check.ended) {
        setError('This meeting has ended.');
        return;
      }

      if (check.requiresPassword) {
        setRequiresPassword(true);
        setCheckedCode(cleanCode);
        return;
      }

      // No password required, proceed directly to prejoin
      navigate(`/join/${cleanCode}`);
    } catch (err: any) {
      setError(err?.message || 'Failed to verify meeting code.');
    } finally {
      setIsChecking(false);
    }
  };

  return (
    <div className="min-h-screen w-full text-black dark:text-white flex flex-col items-center justify-center p-4 sm:p-6 relative z-10 font-sans selection:bg-black/10 dark:selection:bg-white/20 overflow-hidden pointer-events-none">
      {/* Top right theme toggle */}
      <div className="absolute top-4 right-4 z-20 rounded-full bg-white/90 dark:bg-[#141418]/90 border border-black/10 dark:border-white/15 shadow-sm pointer-events-auto">
        <ThemeToggle />
      </div>

      <main id="main-content" className="w-full max-w-sm flex justify-center z-10 relative pointer-events-none">
        <motion.div
          initial={{ opacity: 0, y: 16, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          transition={{ type: 'spring', stiffness: 350, damping: 28 }}
          className="w-full rounded-[24px] bg-white/95 dark:bg-[#101013]/92 border border-black/10 dark:border-white/[0.08] p-6 sm:p-7 shadow-xl dark:shadow-2xl flex flex-col items-center text-center pointer-events-auto"
        >
          <div className="mb-3 flex justify-center">
            <Logo size="lg" showText={false} className="justify-center" />
          </div>

          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-black dark:text-white mb-5">
            Join Meeting
          </h1>

          <AnimatePresence mode="wait">
            {error && (
              <motion.div
                key="join-portal-error"
                initial={{ opacity: 0, y: -6, scale: 0.96 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -6, scale: 0.96 }}
                transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                className="w-full mb-3.5 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-300 text-xs flex items-center gap-2 text-left"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-500 dark:text-red-400" />
                <span>{error}</span>
              </motion.div>
            )}
          </AnimatePresence>

          <form onSubmit={handleJoinSubmit} className="w-full space-y-3.5">
            <div className="relative">
              <Hash className="w-4 h-4 text-neutral-500 dark:text-neutral-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                id="input-portal-join-code"
                type="text"
                value={inputVal}
                onChange={handleInputChange}
                placeholder="Enter 6-digit code or paste"
                autoFocus={!requiresPassword}
                disabled={requiresPassword && isChecking}
                className="w-full h-12 bg-black/5 dark:bg-[#09090b] border border-black/15 dark:border-white/10 rounded-xl pl-10 pr-3 text-sm text-black dark:text-white placeholder-neutral-500 font-mono tracking-wider focus:outline-none focus:border-black/30 dark:focus:border-white/30 transition-colors disabled:opacity-60 touch-manipulation"
              />
            </div>

            <AnimatePresence>
              {requiresPassword && (
                <motion.div
                  key="join-portal-password"
                  initial={{ opacity: 0, height: 0, marginTop: 0 }}
                  animate={{ opacity: 1, height: 'auto', marginTop: 10 }}
                  exit={{ opacity: 0, height: 0, marginTop: 0 }}
                  transition={{ type: 'spring', stiffness: 320, damping: 26 }}
                  className="overflow-hidden"
                >
                  <div className="relative">
                    <Lock className="w-4 h-4 text-amber-500 dark:text-amber-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      id="input-portal-join-password"
                      type="password"
                      value={passwordVal}
                      onChange={handlePasswordChange}
                      placeholder="Enter room password"
                      autoFocus
                      className="w-full h-12 bg-black/5 dark:bg-[#09090b] border border-amber-500/40 rounded-xl pl-10 pr-3 text-sm text-black dark:text-white placeholder-neutral-500 font-mono tracking-wider focus:outline-none focus:border-amber-500 transition-colors touch-manipulation"
                    />
                  </div>
                </motion.div>
              )}
            </AnimatePresence>

            <motion.button
              type="submit"
              disabled={!inputVal.trim() || isChecking}
              whileHover={{ scale: inputVal.trim() && !isChecking ? 1.015 : 1 }}
              whileTap={{ scale: inputVal.trim() && !isChecking ? 0.975 : 1 }}
              transition={{ duration: 0.12, ease: [0.16, 1, 0.3, 1] }}
              className="w-full h-12 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-sm hover:bg-neutral-800 dark:hover:bg-white/90 disabled:opacity-40 transition-colors shadow-sm flex items-center justify-center gap-2 cursor-pointer touch-manipulation"
            >
              <span>{isChecking ? 'Checking...' : requiresPassword ? 'Enter Room' : 'Continue'}</span>
              <ArrowRight className="w-4 h-4" />
            </motion.button>
          </form>

          <div className="mt-6 flex items-center justify-center w-full border-t border-black/10 dark:border-white/10 pt-4 text-xs text-neutral-500 dark:text-neutral-400">
            <motion.button
              type="button"
              onClick={() => navigate('/')}
              whileHover={{ scale: 1.03 }}
              whileTap={{ scale: 0.96 }}
              className="flex items-center gap-1.5 hover:text-black dark:hover:text-white transition-colors cursor-pointer touch-manipulation py-1"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Home</span>
            </motion.button>
          </div>
        </motion.div>
      </main>
    </div>
  );
}
