import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router';
import { motion, AnimatePresence } from 'motion/react';
import { ArrowLeft, ArrowUpRight, History, Lightbulb, AlertCircle, Check } from 'lucide-react';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/theme-toggle';
import { Footer } from '../components/footer';
import { api } from '../lib/api';
import { IdeaCategory, IdeaItem } from '../types';

const CATEGORIES: IdeaCategory[] = ['Feature', 'Improvement', 'Design', 'Other'];
const FILTERS: Array<'All' | IdeaCategory> = ['All', ...CATEGORIES];

function formatIdeaDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric'
  });
}

export function Ideas() {
  const [ideas, setIdeas] = useState<IdeaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeFilter, setActiveFilter] = useState<'All' | IdeaCategory>('All');

  const [isExpanded, setIsExpanded] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState<IdeaCategory>('Feature');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [justSubmitted, setJustSubmitted] = useState(false);

  const titleInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api.getIdeas()
      .then((data) => {
        if (active) setIdeas(Array.isArray(data) ? data : []);
      })
      .catch((err: any) => {
        if (active) setError(err?.message || 'Failed to load ideas');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!justSubmitted) return;
    const timer = window.setTimeout(() => setJustSubmitted(false), 2400);
    return () => window.clearTimeout(timer);
  }, [justSubmitted]);

  const filteredIdeas = useMemo(() => {
    const sorted = [...ideas].sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
    if (activeFilter === 'All') return sorted;
    return sorted.filter((item) => item.category === activeFilter);
  }, [ideas, activeFilter]);

  const submitIdea = async () => {
    if (title.trim().length < 3 || isSubmitting) return;
    setIsSubmitting(true);
    setError(null);
    try {
      const created = await api.createIdea({
        title: title.trim(),
        description: description.trim(),
        category
      });
      setIdeas((prev) => [created, ...prev]);
      setTitle('');
      setDescription('');
      setCategory('Feature');
      setIsExpanded(false);
      setJustSubmitted(true);
      if (activeFilter !== 'All' && activeFilter !== created.category) {
        setActiveFilter('All');
      }
    } catch (err: any) {
      setError(err?.message || 'Could not submit idea');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitIdea();
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
      e.preventDefault();
      void submitIdea();
    }
  };

  const focusComposer = () => {
    setIsExpanded(true);
    window.setTimeout(() => {
      titleInputRef.current?.focus();
    }, 30);
  };

  return (
    <div className="liquid-page-bg relative z-10 min-h-screen bg-[#F5F5F7] dark:bg-[#070709] text-black dark:text-white flex flex-col font-sans selection:bg-black/10 dark:selection:bg-white/20 transition-colors duration-200">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/80 dark:bg-[#070709]/80 backdrop-blur-xl border-b border-black/[0.08] dark:border-white/[0.08] px-4 sm:px-8 py-4">
        <div className="max-w-2xl mx-auto flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center hover:opacity-90 transition-opacity shrink-0">
            <Logo size="sm" />
          </Link>

          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            <Link
              to="/changelog"
              title="Changelog"
              aria-label="Changelog"
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 flex items-center justify-center transition-all text-black/80 dark:text-white/80 cursor-pointer shrink-0"
            >
              <History className="w-4 h-4 shrink-0" />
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
      <main className="flex-1 w-full max-w-2xl mx-auto px-4 sm:px-8 py-10 sm:py-14">
        <motion.div
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-8"
        >
          {/* Intro */}
          <div className="flex items-end justify-between gap-4">
            <div className="space-y-1.5">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-black dark:text-white">
                Ideas
              </h1>
              <p className="text-sm text-black/60 dark:text-white/60 leading-relaxed">
                Suggest features, workflow improvements, or quiet design refinements.
              </p>
            </div>

            <AnimatePresence>
              {justSubmitted && (
                <motion.div
                  key="idea-submitted-toast"
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.18 }}
                  className="hidden sm:flex items-center gap-1.5 text-xs font-medium text-emerald-700 dark:text-emerald-400 whitespace-nowrap shrink-0 pb-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Idea shared</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Error Banner */}
          <AnimatePresence>
            {error && (
              <motion.div
                key="idea-error-banner"
                initial={{ opacity: 0, y: -4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-700 dark:text-red-300 text-xs flex items-center gap-2.5"
              >
                <AlertCircle className="w-4 h-4 shrink-0 text-red-500 dark:text-red-400" />
                <span>{error}</span>
              </motion.div>
            )}
          </AnimatePresence>

          {/* Compact Expandable Composer */}
          <form
            onSubmit={handleSubmit}
            className={`rounded-[20px] bg-white dark:bg-[#101013] border transition-colors shadow-sm ${
              isExpanded
                ? 'border-black/20 dark:border-white/20'
                : 'border-black/[0.08] dark:border-white/[0.08]'
            }`}
          >
            <div className="flex items-center gap-2 px-4 sm:px-5 py-2">
              <input
                ref={titleInputRef}
                id="input-idea-title"
                type="text"
                value={title}
                onFocus={() => setIsExpanded(true)}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="What would make Orea Meet better?"
                maxLength={160}
                className="w-full h-11 bg-transparent text-sm sm:text-[15px] text-black dark:text-white placeholder-black/40 dark:placeholder-white/40 focus:outline-none"
              />
              {!isExpanded && (
                <button
                  type="button"
                  onClick={focusComposer}
                  className="h-9 px-3.5 rounded-xl bg-black text-white dark:bg-white dark:text-black text-xs font-medium hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
                >
                  <span>Suggest</span>
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {isExpanded && (
              <div className="px-4 sm:px-5 pb-4 pt-1 space-y-4 border-t border-black/[0.06] dark:border-white/[0.06]">
                <textarea
                  id="input-idea-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Optional context — when does this come up, or how should it work?"
                  rows={3}
                  maxLength={1500}
                  className="w-full pt-2 bg-transparent text-sm text-black/85 dark:text-white/85 placeholder-black/40 dark:placeholder-white/40 focus:outline-none resize-none leading-relaxed"
                />

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  {/* Category Segmented Control */}
                  <div
                    role="group"
                    aria-label="Idea category"
                    className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.05] overflow-x-auto max-w-full"
                  >
                    {CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                          category === cat
                            ? 'bg-white dark:bg-[#1b1b20] text-black dark:text-white shadow-xs'
                            : 'text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 ml-auto">
                    <button
                      type="button"
                      onClick={() => {
                        setIsExpanded(false);
                        setError(null);
                      }}
                      className="h-9 px-3.5 rounded-xl text-xs font-medium text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.06] transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      Cancel
                    </button>
                    <motion.button
                      id="btn-submit-idea"
                      type="submit"
                      disabled={title.trim().length < 3 || isSubmitting}
                      whileTap={{ scale: title.trim().length >= 3 && !isSubmitting ? 0.97 : 1 }}
                      className="h-9 px-4 rounded-xl bg-black text-white dark:bg-white dark:text-black text-xs font-semibold hover:opacity-90 disabled:opacity-35 transition-opacity cursor-pointer whitespace-nowrap shrink-0"
                    >
                      {isSubmitting ? 'Submitting...' : 'Submit idea'}
                    </motion.button>
                  </div>
                </div>
              </div>
            )}
          </form>

          {/* Filter Bar & List */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Filter ideas by category"
                className="flex items-center gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.05] overflow-x-auto max-w-full"
              >
                {FILTERS.map((filter) => (
                  <button
                    key={filter}
                    type="button"
                    role="tab"
                    aria-selected={activeFilter === filter}
                    onClick={() => setActiveFilter(filter)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      activeFilter === filter
                        ? 'bg-white dark:bg-[#1b1b20] text-black dark:text-white shadow-xs'
                        : 'text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white'
                    }`}
                  >
                    {filter}
                  </button>
                ))}
              </div>

              <span className="text-xs text-black/45 dark:text-white/45 tabular-nums whitespace-nowrap shrink-0">
                {filteredIdeas.length} {filteredIdeas.length === 1 ? 'idea' : 'ideas'}
              </span>
            </div>

            {loading ? (
              <div className="rounded-[20px] bg-white dark:bg-[#101013] border border-black/[0.08] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.06]">
                {[0, 1, 2].map((idx) => (
                  <div key={idx} className="p-5 sm:px-6 space-y-2.5 animate-pulse">
                    <div className="h-4 w-2/3 rounded bg-black/[0.07] dark:bg-white/[0.08]" />
                    <div className="h-3.5 w-11/12 rounded bg-black/[0.04] dark:bg-white/[0.05]" />
                    <div className="h-3 w-40 rounded bg-black/[0.04] dark:bg-white/[0.05]" />
                  </div>
                ))}
              </div>
            ) : filteredIdeas.length === 0 ? (
              <div className="p-10 rounded-[20px] bg-white dark:bg-[#101013] border border-black/[0.08] dark:border-white/[0.08] text-center space-y-3">
                <div className="w-10 h-10 rounded-full bg-black/[0.05] dark:bg-white/[0.06] flex items-center justify-center mx-auto text-black/55 dark:text-white/55">
                  <Lightbulb className="w-4 h-4" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-black dark:text-white">
                    {activeFilter === 'All' ? 'No ideas yet' : `No ${activeFilter.toLowerCase()} ideas yet`}
                  </p>
                  <p className="text-xs text-black/55 dark:text-white/55 max-w-xs mx-auto leading-relaxed">
                    {activeFilter === 'All'
                      ? 'Share the first suggestion to help shape where Orea Meet goes next.'
                      : 'Switch filters or add a new idea in this category.'}
                  </p>
                </div>
                <div className="pt-1">
                  {activeFilter === 'All' ? (
                    <button
                      type="button"
                      onClick={focusComposer}
                      className="h-9 px-4 rounded-xl bg-black text-white dark:bg-white dark:text-black text-xs font-medium hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      Suggest the first idea
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveFilter('All')}
                      className="h-9 px-4 rounded-xl bg-black/[0.06] dark:bg-white/[0.08] text-black dark:text-white text-xs font-medium hover:opacity-85 transition-opacity cursor-pointer"
                    >
                      Show all ideas
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="rounded-[20px] bg-white dark:bg-[#101013] border border-black/[0.08] dark:border-white/[0.08] divide-y divide-black/[0.06] dark:divide-white/[0.06] shadow-sm overflow-hidden">
                {filteredIdeas.map((idea) => (
                  <motion.article
                    key={idea.id}
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                    className="p-5 sm:px-6 space-y-2 hover:bg-black/[0.015] dark:hover:bg-white/[0.015] transition-colors"
                  >
                    <h2 className="text-[15px] font-semibold tracking-tight text-black dark:text-white leading-snug">
                      {idea.title}
                    </h2>

                    {idea.description && (
                      <p className="text-sm text-black/65 dark:text-white/65 leading-relaxed whitespace-pre-wrap">
                        {idea.description}
                      </p>
                    )}

                    <div className="pt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-black/45 dark:text-white/45">
                      {idea.status && idea.status !== 'Open' && (
                        <>
                          <span
                            className={`font-medium ${
                              idea.status === 'Shipped'
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : 'text-black/80 dark:text-white/80'
                            }`}
                          >
                            {idea.status}
                          </span>
                          <span aria-hidden="true">·</span>
                        </>
                      )}
                      <span className="font-medium text-black/60 dark:text-white/60">
                        {idea.category}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{idea.authorName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{formatIdeaDate(idea.createdAt)}</span>
                    </div>
                  </motion.article>
                ))}
              </div>
            )}
          </section>
        </motion.div>
      </main>

      <Footer variant="full" maxWidthClass="max-w-3xl" />
    </div>
  );
}
