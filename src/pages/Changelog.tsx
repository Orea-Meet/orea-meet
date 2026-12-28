import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { ArrowLeft, Lightbulb } from 'lucide-react';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/theme-toggle';
import { Footer } from '../components/footer';
import { OPEN_SOURCE_URL } from '../components/social-links';
import { api } from '../lib/api';
import { ChangelogEntry } from '../types';

const CATEGORY_PREFIX_RE = /^(Added|Improved|Changed|Fixed|Removed|Security):\s*(.+)$/i;

function formatVersionLabel(version: string): string {
  const trimmed = (version || '').trim().replace(/^v/i, '');
  return trimmed ? `v${trimmed}` : 'v0.0';
}

export function Changelog() {
  const [entries, setEntries] = useState<ChangelogEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.getChangelog()
      .then((data) => {
        if (active) setEntries(Array.isArray(data) ? data : []);
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Failed to load changelog');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="liquid-page-bg relative z-10 min-h-screen bg-[#F5F5F7] dark:bg-[#070709] text-black dark:text-white flex flex-col font-sans selection:bg-black/10 dark:selection:bg-white/20 transition-colors duration-200">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-[#F5F5F7]/85 dark:bg-[#070709]/85 backdrop-blur-xl border-b border-black/[0.06] dark:border-white/[0.07] px-5 sm:px-8 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center hover:opacity-85 transition-opacity shrink-0">
            <Logo size="sm" />
          </Link>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <Link
              to="/ideas"
              title="Ideas"
              aria-label="Ideas"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 flex items-center justify-center transition-all text-black/80 dark:text-white/80 cursor-pointer shrink-0"
            >
              <Lightbulb className="w-4 h-4 shrink-0" />
            </Link>
            <ThemeToggle />
            <Link
              to="/"
              className="flex items-center gap-1.5 text-xs font-medium text-black/75 dark:text-white/75 hover:text-black dark:hover:text-white bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 px-4 h-9 sm:h-10 rounded-full transition-all whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5 shrink-0" />
              <span>Home</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-3xl mx-auto px-5 sm:px-8 py-12 sm:py-16">
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
        >
          {/* Editorial Title Block */}
          <div className="pb-10 sm:pb-12 flex flex-col sm:flex-row sm:items-end justify-between gap-4 border-b border-black/[0.08] dark:border-white/[0.08]">
            <div className="space-y-2 max-w-lg">
              <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-black dark:text-white">
                Changelog
              </h1>
              <p className="text-sm sm:text-[15px] text-black/55 dark:text-white/55 leading-relaxed">
                Release history, security hardening, and refinements across Orea Meet.
              </p>
            </div>

            <div className="flex items-center gap-4 shrink-0">
              <a
                href={`${OPEN_SOURCE_URL}/blob/main/CHANGELOG.md`}
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs font-mono text-black/50 dark:text-white/50 hover:text-black dark:hover:text-white transition-colors underline underline-offset-4 decoration-black/20 dark:decoration-white/20 hover:decoration-black/60 dark:hover:decoration-white/60 whitespace-nowrap"
              >
                CHANGELOG.md
              </a>
              <Link
                to="/ideas"
                className="text-xs font-medium text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white transition-colors underline underline-offset-4 decoration-black/20 dark:decoration-white/20 hover:decoration-black/60 dark:hover:decoration-white/60 whitespace-nowrap"
              >
                Suggest an idea
              </Link>
            </div>
          </div>

          {error ? (
            <div className="py-12 text-sm text-red-600 dark:text-red-400">
              {error}
            </div>
          ) : loading ? (
            <div className="divide-y divide-black/[0.07] dark:divide-white/[0.07]">
              {[0, 1].map((idx) => (
                <div
                  key={idx}
                  className="py-10 sm:py-12 grid grid-cols-1 md:grid-cols-[150px_1fr] gap-y-4 gap-x-10 animate-pulse"
                >
                  <div className="space-y-2">
                    <div className="h-3.5 w-10 rounded bg-black/[0.07] dark:bg-white/[0.08]" />
                    <div className="h-3.5 w-16 rounded bg-black/[0.05] dark:bg-white/[0.06]" />
                  </div>
                  <div className="space-y-3 max-w-xl">
                    <div className="h-5 w-2/3 rounded bg-black/[0.07] dark:bg-white/[0.08]" />
                    <div className="h-4 w-11/12 rounded bg-black/[0.05] dark:bg-white/[0.06]" />
                    <div className="h-4 w-5/6 rounded bg-black/[0.04] dark:bg-white/[0.05]" />
                  </div>
                </div>
              ))}
            </div>
          ) : entries.length === 0 ? (
            <div className="py-14 text-sm text-black/55 dark:text-white/55">
              No updates published yet.
            </div>
          ) : (
            <div className="divide-y divide-black/[0.07] dark:divide-white/[0.07]">
              {entries.map((entry, idx) => (
                <motion.article
                  key={entry.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.2, delay: idx * 0.035, ease: [0.16, 1, 0.3, 1] }}
                  className="py-10 sm:py-12 grid grid-cols-1 md:grid-cols-[150px_1fr] gap-y-4 gap-x-10 items-start"
                >
                  {/* Left Column: Quiet Version & Date */}
                  <div className="md:sticky md:top-24 flex md:flex-col items-baseline md:items-start gap-2.5 md:gap-1 pt-0.5">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono tabular-nums font-semibold tracking-tight text-black dark:text-white">
                        {formatVersionLabel(entry.version)}
                      </span>
                      {idx === 0 && (
                        <span className="text-[10px] font-mono uppercase tracking-wider text-black/45 dark:text-white/45">
                          Latest
                        </span>
                      )}
                    </div>
                    <span className="text-xs font-mono tabular-nums text-black/45 dark:text-white/45">
                      {entry.date}
                    </span>
                  </div>

                  {/* Right Column: Release Narrative */}
                  <div className="space-y-4 max-w-xl">
                    <div className="space-y-1.5">
                      <h2 className="text-lg sm:text-xl font-semibold tracking-tight text-black dark:text-white leading-snug">
                        {entry.title}
                      </h2>
                      {entry.summary && (
                        <p className="text-sm text-black/60 dark:text-white/60 leading-relaxed">
                          {entry.summary}
                        </p>
                      )}
                    </div>

                    {entry.highlights.length > 0 && (
                      <ul className="space-y-2.5 pt-1">
                        {entry.highlights.map((item, hIdx) => {
                          const match = item.match(CATEGORY_PREFIX_RE);
                          return (
                            <li
                              key={hIdx}
                              className="text-sm text-black/75 dark:text-white/75 flex items-start gap-3 leading-relaxed"
                            >
                              <span
                                aria-hidden="true"
                                className="text-black/30 dark:text-white/30 select-none shrink-0"
                              >
                                —
                              </span>
                              <span>
                                {match ? (
                                  <>
                                    <span className="font-mono text-[11px] uppercase tracking-wider text-black/55 dark:text-white/55 mr-2">
                                      {match[1]}
                                    </span>
                                    <span>{match[2]}</span>
                                  </>
                                ) : (
                                  item
                                )}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>
                </motion.article>
              ))}
            </div>
          )}
        </motion.div>
      </main>

      <Footer variant="full" maxWidthClass="max-w-3xl" />
    </div>
  );
}
