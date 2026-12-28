import React, { useState, useEffect, useRef } from 'react';
import { motion, AnimatePresence } from 'motion/react';
import {
  X, BarChart3,
  FileText, FolderUp, Plus,
  Check, Download, Paperclip,
  Trash2, Lock, Radio, FileCode,
  FileSpreadsheet, FileImage, File,
  Copy, Sparkles, CheckCircle2,
  ListOrdered, CheckSquare, Lightbulb
} from 'lucide-react';
import { api, getStoredUser } from '../../lib/api';
import { Meeting, PollItem } from '../../types';
import { copyText } from '../../utils/url';

function isSameParticipantId(a?: string, b?: string): boolean {
  if (!a || !b) return false;
  return a === b || a.startsWith(`${b}_`) || b.startsWith(`${a}_`);
}

interface SharedFile {
  id: string;
  name: string;
  size: string;
  sizeBytes?: number;
  mimeType?: string;
  sender: string;
  uploadedById?: string;
  timestamp: string;
  url?: string;
}

interface ActivitiesPanelProps {
  isOpen: boolean;
  onClose: () => void;
  isHost?: boolean;
  isHostOrModerator: boolean;
  meetingId: string;
  userName: string;
  userId?: string;
  meeting?: Meeting | null;
  onShowToast?: (msg: string) => void;
}

type ActivityTab = 'polls' | 'notes' | 'files';

export function ActivitiesPanel({
  isOpen,
  onClose,
  isHost = false,
  isHostOrModerator,
  meetingId,
  userName,
  userId,
  meeting,
  onShowToast
}: ActivitiesPanelProps) {
  const [activeTab, setActiveTab] = useState<ActivityTab>('polls');
  const currentUserId = userId || userName || 'user_anon';

  // 1. Polls state
  const [polls, setPolls] = useState<PollItem[]>(() => meeting?.polls || []);
  const [localVotedPollIds, setLocalVotedPollIds] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    (meeting?.polls || []).forEach((p) => {
      if (p.hasVoted) initial.add(p.id);
    });
    return initial;
  });
  const [showCreatePoll, setShowCreatePoll] = useState(false);
  const [newQuestion, setNewQuestion] = useState('');
  const [newOptions, setNewOptions] = useState(['', '']);
  const [isSubmittingPoll, setIsSubmittingPoll] = useState(false);

  // 2. Notes state
  const [notes, setNotes] = useState<string>(() => meeting?.notes || '');
  const [copiedNotes, setCopiedNotes] = useState(false);
  const [saveStatus, setSaveStatus] = useState<'synced' | 'saving' | 'idle'>('synced');
  const isTypingRef = useRef(false);
  const saveTimeoutRef = useRef<any>(null);
  const copyTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMountedRef = useRef(true);
  const hasPendingSaveRef = useRef(false);
  const latestNotesRef = useRef(notes);
  const meetingIdRef = useRef(meetingId);
  latestNotesRef.current = notes;
  meetingIdRef.current = meetingId;

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (saveTimeoutRef.current) {
        clearTimeout(saveTimeoutRef.current);
        saveTimeoutRef.current = null;
      }
      if (copyTimeoutRef.current) {
        clearTimeout(copyTimeoutRef.current);
        copyTimeoutRef.current = null;
      }
      if (hasPendingSaveRef.current && meetingIdRef.current) {
        hasPendingSaveRef.current = false;
        api.saveNotes(meetingIdRef.current, latestNotesRef.current).catch(() => {});
      }
    };
  }, []);

  // 3. Files state
  const [files, setFiles] = useState<SharedFile[]>(() => meeting?.files || []);
  const [isUploading, setIsUploading] = useState(false);
  const [isDragging, setIsDragging] = useState(false);

  // Sync props from meeting
  useEffect(() => {
    if (meeting?.polls) {
      setPolls(meeting.polls);
      setLocalVotedPollIds((prev) => {
        let changed = false;
        const next = new Set(prev);
        for (const p of meeting.polls!) {
          if (p.hasVoted && !next.has(p.id)) {
            next.add(p.id);
            changed = true;
          }
        }
        return changed ? next : prev;
      });
    }
  }, [meeting?.polls]);

  useEffect(() => {
    if (meeting?.files) {
      setFiles(meeting.files);
    }
  }, [meeting?.files]);

  useEffect(() => {
    // Only update remote notes if user is not actively typing
    if (meeting?.notes !== undefined && !isTypingRef.current) {
      setNotes(meeting.notes);
      setSaveStatus('synced');
    }
  }, [meeting?.notes]);

  // Initial load on open
  useEffect(() => {
    if (!meetingId || !isOpen) return;
    let cancelled = false;

    api.getFiles(meetingId).then((res) => {
      if (!cancelled && isMountedRef.current && Array.isArray(res)) setFiles(res);
    }).catch(() => {});

    api.getNotes(meetingId).then((res) => {
      if (!cancelled && isMountedRef.current && res.notes !== undefined && !isTypingRef.current) {
        setNotes(res.notes);
      }
    }).catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [meetingId, isOpen]);

  if (!isOpen) return null;

  // --- Polls Handlers ---
  const handleVote = async (pollId: string, optionId: string) => {
    if (!meetingId) return;
    try {
      const updatedPoll = await api.votePoll(meetingId, pollId, optionId, currentUserId);
      setLocalVotedPollIds((prev) => {
        const next = new Set(prev);
        next.add(pollId);
        return next;
      });
      setPolls(prev => prev.map(p => p.id === pollId ? { ...updatedPoll, hasVoted: true } : p));
      if (onShowToast) onShowToast('Vote recorded');
    } catch (err: any) {
      if (onShowToast) {
        onShowToast(err.message || 'Already voted or poll closed');
      }
    }
  };

  const handleCreatePoll = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newQuestion.trim() || !meetingId) return;
    const validOptions = newOptions.filter(o => o.trim().length > 0);
    if (validOptions.length < 2) {
      if (onShowToast) onShowToast('Please provide at least 2 options');
      return;
    }

    setIsSubmittingPoll(true);
    try {
      const created = await api.createPoll(meetingId, {
        question: newQuestion.trim(),
        options: validOptions
      });
      setPolls(prev => [created, ...prev]);
      setNewQuestion('');
      setNewOptions(['', '']);
      setShowCreatePoll(false);
      if (onShowToast) onShowToast('Poll launched live to all participants');
    } catch (err: any) {
      if (onShowToast) onShowToast(err.message || 'Failed to create poll');
    } finally {
      setIsSubmittingPoll(false);
    }
  };

  const handleClosePoll = async (pollId: string) => {
    if (!meetingId) return;
    try {
      const closed = await api.closePoll(meetingId, pollId);
      setPolls(prev => prev.map(p => p.id === pollId ? closed : p));
      if (onShowToast) onShowToast('Poll closed to new votes');
    } catch {
      if (onShowToast) onShowToast('Failed to close poll');
    }
  };

  const handleDeletePoll = async (pollId: string) => {
    if (!meetingId) return;
    try {
      await api.deletePoll(meetingId, pollId);
      setPolls(prev => prev.filter(p => p.id !== pollId));
      if (onShowToast) onShowToast('Poll deleted');
    } catch {
      if (onShowToast) onShowToast('Failed to delete poll');
    }
  };

  // --- Notes Handlers ---
  const handleNotesChange = (val: string) => {
    setNotes(val);
    latestNotesRef.current = val;
    isTypingRef.current = true;
    hasPendingSaveRef.current = true;
    setSaveStatus('saving');

    if (saveTimeoutRef.current) {
      clearTimeout(saveTimeoutRef.current);
    }

    saveTimeoutRef.current = setTimeout(async () => {
      saveTimeoutRef.current = null;
      if (!meetingIdRef.current) return;
      hasPendingSaveRef.current = false;
      try {
        await api.saveNotes(meetingIdRef.current, val);
        if (isMountedRef.current) setSaveStatus('synced');
      } catch (err: any) {
        if (isMountedRef.current) {
          setSaveStatus('idle');
          if (onShowToast && err?.message) onShowToast(err.message);
        }
      } finally {
        isTypingRef.current = false;
      }
    }, 400);
  };

  const insertTemplate = (snippet: string) => {
    const updated = notes + (notes.endsWith('\n') ? '' : '\n\n') + snippet;
    handleNotesChange(updated);
  };

  const handleDownloadNotes = () => {
    const blob = new Blob([notes], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `meeting-notes-${meetingId || 'session'}.md`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    if (onShowToast) onShowToast('Notes downloaded as Markdown');
  };

  // --- Files Handlers ---
  const handleFileUpload = async (file: File) => {
    if (!file || !meetingId) return;
    setIsUploading(true);
    try {
      const uploaded = await api.uploadFile(meetingId, file);
      setFiles(prev => [uploaded, ...prev.filter(f => f.id !== uploaded.id)]);
      if (onShowToast) onShowToast(`Shared "${uploaded.name || file.name}" live with participants`);
    } catch (err: any) {
      if (onShowToast) onShowToast(err.message || 'File upload failed');
    } finally {
      setIsUploading(false);
    }
  };

  const handleDownloadFile = async (file: SharedFile) => {
    if (!meetingId || !file?.id) return;
    try {
      await api.downloadFile(meetingId, file.id, file.name);
    } catch (err: any) {
      if (onShowToast) onShowToast(err?.message || 'File download failed');
    }
  };

  const handleDeleteFile = async (fileId: string) => {
    if (!meetingId) return;
    try {
      await api.deleteFile(meetingId, fileId);
      setFiles(prev => prev.filter(f => f.id !== fileId));
      if (onShowToast) onShowToast('File removed');
    } catch (err: any) {
      if (onShowToast) onShowToast(err?.message || 'Failed to remove file');
    }
  };



  const getFileIcon = (filename: string) => {
    const ext = filename.split('.').pop()?.toLowerCase() || '';
    if (['jpg', 'jpeg', 'png', 'gif', 'svg', 'webp'].includes(ext)) {
      return <FileImage className="w-4 h-4 text-emerald-400" />;
    }
    if (['ts', 'tsx', 'js', 'jsx', 'json', 'html', 'css', 'py'].includes(ext)) {
      return <FileCode className="w-4 h-4 text-cyan-400" />;
    }
    if (['csv', 'xlsx', 'xls', 'tsv'].includes(ext)) {
      return <FileSpreadsheet className="w-4 h-4 text-emerald-300" />;
    }
    return <File className="w-4 h-4 text-black/60 dark:text-white/60" />;
  };

  const activePollsCount = polls.filter(p => p.active !== false && p.status !== 'closed').length;
  const notesSettings = meeting?.settings?.notes;
  const isNotesDisabled = notesSettings?.notesEnabled === false && !isHost;
  const notesWhoCanEdit = notesSettings?.whoCanEdit || 'everyone';
  const canEditNotes = !isNotesDisabled && (
    notesWhoCanEdit === 'host_only'
      ? isHost
      : notesWhoCanEdit === 'host_moderator'
        ? (isHost || isHostOrModerator)
        : true
  );
  const filesSettings = meeting?.settings?.files;
  const canUploadFiles =
    (filesSettings?.fileSharingEnabled !== false || isHost) &&
    (filesSettings?.whoCanUpload !== 'host_moderator' || isHost || isHostOrModerator) &&
    (meeting?.settings?.participants?.uploadFiles !== 'host_only' || isHost);

  return (
    <motion.aside
      initial={{ opacity: 0, y: 30 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 30 }}
      transition={{ type: 'spring', stiffness: 350, damping: 30 }}
      className="fixed inset-x-0 bottom-0 top-12 sm:top-16 z-50 rounded-t-[28px] bg-white/98 dark:bg-[#121215]/98 text-black dark:text-white backdrop-blur-2xl border-t border-black/10 dark:border-white/15 shadow-2xl flex flex-col md:relative md:inset-auto md:top-0 md:w-[420px] md:h-full md:rounded-3xl md:ml-4 md:border md:border-black/10 md:dark:border-white/10 overflow-hidden font-sans"
    >
      {/* Header */}
      <div className="p-4 sm:p-5 border-b border-black/10 dark:border-white/10 flex items-center justify-between bg-black/[0.02] dark:bg-black/20">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-xl bg-black/5 dark:bg-white/10 flex items-center justify-center border border-black/10 dark:border-white/10">
            <Sparkles className="w-4 h-4 text-black dark:text-white" />
          </div>
          <div>
            <h2 className="text-sm font-semibold tracking-tight text-black dark:text-white">Activities</h2>
          </div>
        </div>
        <button
          onClick={onClose}
          className="w-8 h-8 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white transition-colors cursor-pointer border border-black/5 dark:border-white/5"
          title="Close Activities"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Tabs list */}
      <div className="grid grid-cols-3 border-b border-black/10 dark:border-white/10 text-xs bg-black/[0.02] dark:bg-[#141418]">
        {[
          {
            id: 'polls' as const,
            label: 'Polls',
            icon: <BarChart3 className="w-3.5 h-3.5" />,
            badge: activePollsCount > 0 ? activePollsCount : null
          },
          {
            id: 'notes' as const,
            label: 'Notes',
            icon: <FileText className="w-3.5 h-3.5" />,
            badge: null
          },
          {
            id: 'files' as const,
            label: 'Files',
            icon: <FolderUp className="w-3.5 h-3.5" />,
            badge: files.length > 0 ? files.length : null
          }
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id)}
            className={`py-3 flex items-center justify-center gap-1.5 border-b-2 transition-all cursor-pointer ${
              activeTab === tab.id
                ? 'border-black dark:border-white text-black dark:text-white font-medium bg-black/[0.04] dark:bg-white/[0.04]'
                : 'border-transparent text-black/50 dark:text-white/50 hover:text-black/80 dark:hover:text-white/80 hover:bg-black/[0.02] dark:hover:bg-white/[0.02]'
            }`}
          >
            {tab.icon}
            <span className="text-xs">{tab.label}</span>
            {tab.badge !== null && (
              <span className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono ${
                activeTab === tab.id ? 'bg-black text-white dark:bg-white dark:text-black font-semibold' : 'bg-black/10 dark:bg-white/15 text-black/70 dark:text-white/70'
              }`}>
                {tab.badge}
              </span>
            )}
          </button>
        ))}
      </div>

      {/* Content Body */}
      <div className="flex-1 overflow-y-auto p-4 custom-scrollbar space-y-4">
        {/* ================= 1. POLLS TAB ================= */}
        {activeTab === 'polls' && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs text-black/55 dark:text-white/50">
                <Radio className="w-3.5 h-3.5 text-emerald-500 dark:text-emerald-400" />
                <span>Polls · {polls.length}</span>
              </div>
              {isHostOrModerator && (
                <button
                  type="button"
                  onClick={() => setShowCreatePoll(!showCreatePoll)}
                  className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-xs hover:opacity-90 transition-all cursor-pointer shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{showCreatePoll ? 'Cancel' : 'New poll'}</span>
                </button>
              )}
            </div>

            {/* Create Poll Form */}
            <AnimatePresence>
              {showCreatePoll && (
                <motion.form
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  onSubmit={handleCreatePoll}
                  className="p-4 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] border border-black/10 dark:border-white/15 space-y-3 overflow-hidden"
                >
                  <div className="text-xs font-semibold text-black/90 dark:text-white/90">Launch New Poll</div>
                  <input
                    type="text"
                    placeholder="Ask a question..."
                    value={newQuestion}
                    onChange={(e) => setNewQuestion(e.target.value)}
                    className="w-full bg-white dark:bg-black/50 border border-black/15 dark:border-white/15 rounded-xl px-3 py-2 text-xs text-black dark:text-white placeholder:text-black/35 dark:placeholder:text-white/30 focus:outline-none focus:border-black/40 dark:focus:border-white/40"
                    autoFocus
                  />
                  <div className="space-y-2">
                    {newOptions.map((opt, i) => (
                      <div key={`opt_${i}`} className="flex items-center gap-2">
                        <span className="text-[11px] font-mono text-black/45 dark:text-white/40 w-4">{i + 1}.</span>
                        <input
                          type="text"
                          placeholder={`Option ${i + 1}`}
                          value={opt}
                          onChange={(e) => {
                            const updated = [...newOptions];
                            updated[i] = e.target.value;
                            setNewOptions(updated);
                          }}
                          className="flex-1 bg-white dark:bg-black/50 border border-black/15 dark:border-white/15 rounded-xl px-3 py-1.5 text-xs text-black dark:text-white placeholder:text-black/35 dark:placeholder:text-white/30 focus:outline-none focus:border-black/40 dark:focus:border-white/40"
                        />
                        {newOptions.length > 2 && (
                          <button
                            type="button"
                            onClick={() => setNewOptions(newOptions.filter((_, idx) => idx !== i))}
                            className="text-black/40 dark:text-white/40 hover:text-red-500 dark:hover:text-red-400 p-1 cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    {newOptions.length < 5 ? (
                      <button
                        type="button"
                        onClick={() => setNewOptions([...newOptions, ''])}
                        className="text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white text-[11px] font-medium flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>Add Option</span>
                      </button>
                    ) : <div />}

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowCreatePoll(false)}
                        className="px-3 py-1.5 rounded-xl text-xs text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white cursor-pointer"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={isSubmittingPoll || !newQuestion.trim()}
                        className="px-4 py-1.5 rounded-xl bg-black text-white dark:bg-white dark:text-black font-semibold text-xs hover:opacity-90 disabled:opacity-40 cursor-pointer shadow-sm"
                      >
                        {isSubmittingPoll ? 'Launching...' : 'Launch Poll'}
                      </button>
                    </div>
                  </div>
                </motion.form>
              )}
            </AnimatePresence>

            {/* Polls List */}
            <div className="space-y-3">
              {polls.length === 0 ? (
                <div className="p-8 text-center rounded-2xl bg-black/[0.02] dark:bg-white/[0.02] space-y-1.5">
                  <BarChart3 className="w-6 h-6 text-black/30 dark:text-white/30 mx-auto" />
                  <div className="text-xs font-medium text-black/75 dark:text-white/75">No polls yet</div>
                </div>
              ) : (
                polls.map((poll) => {
                  const totalVotes = poll.options.reduce((acc, o) => acc + o.votes, 0);
                  const isClosed = poll.status === 'closed' || poll.active === false;
                  const storedUid = getStoredUser()?.id;
                  const hasVoted = Boolean(
                    poll.hasVoted ||
                    localVotedPollIds.has(poll.id) ||
                    poll.votedUserIds?.some(
                      vid => isSameParticipantId(vid, currentUserId) || isSameParticipantId(vid, storedUid)
                    )
                  );

                  return (
                    <div
                      key={poll.id}
                      className="p-4 rounded-2xl bg-black/[0.02] dark:bg-white/[0.03] border border-black/10 dark:border-white/10 space-y-3 transition-all hover:border-black/20 dark:hover:border-white/20"
                    >
                      {/* Poll Header */}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="flex items-center gap-2">
                            <span className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-medium ${
                              isClosed ? 'bg-black/10 dark:bg-white/10 text-black/55 dark:text-white/50' : 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            }`}>
                              {isClosed ? <Lock className="w-2.5 h-2.5" /> : <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400 animate-pulse" />}
                              {isClosed ? 'Closed' : 'Live'}
                            </span>
                            {hasVoted && (
                              <span className="inline-flex items-center gap-1 text-[10px] text-emerald-600 dark:text-emerald-400 font-medium">
                                <CheckCircle2 className="w-3 h-3" />
                                Voted
                              </span>
                            )}
                          </div>
                          <div className="font-semibold text-xs text-black dark:text-white mt-1.5 leading-snug">{poll.question}</div>
                          <div className="text-[10px] text-black/45 dark:text-white/40 mt-1">
                            {totalVotes} vote{totalVotes === 1 ? '' : 's'} {poll.createdBy ? `• By ${poll.createdBy}` : ''}
                          </div>
                        </div>

                        {isHostOrModerator && (
                          <div className="flex items-center gap-1 shrink-0">
                            {!isClosed && (
                              <button
                                type="button"
                                onClick={() => handleClosePoll(poll.id)}
                                className="p-1 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/15 text-black/60 dark:text-white/60 hover:text-black dark:hover:text-white text-[10px] cursor-pointer"
                                title="End Poll"
                              >
                                End
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleDeletePoll(poll.id)}
                              className="p-1 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-red-500/20 text-black/40 dark:text-white/40 hover:text-red-500 dark:hover:text-red-400 cursor-pointer"
                              title="Delete Poll"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      {/* Options & Live Percentages */}
                      <div className="space-y-2 pt-1">
                        {poll.options.map((option) => {
                          const percentage = totalVotes > 0 ? Math.round((option.votes / totalVotes) * 100) : 0;

                          return (
                            <button
                              key={option.id}
                              type="button"
                              onClick={() => !isClosed && handleVote(poll.id, option.id)}
                              disabled={isClosed}
                              className={`w-full text-left p-2.5 rounded-xl border relative overflow-hidden transition-all group ${
                                isClosed ? 'cursor-default border-black/5 dark:border-white/5 bg-black/[0.03] dark:bg-black/20 opacity-80' : 'cursor-pointer border-black/10 dark:border-white/10 bg-black/[0.03] dark:bg-black/30 hover:border-black/25 dark:hover:border-white/30'
                              }`}
                            >
                              {/* Live Progress fill */}
                              <div
                                className="absolute inset-y-0 left-0 bg-black/10 dark:bg-white/10 group-hover:bg-black/15 dark:group-hover:bg-white/15 transition-all duration-500 ease-out"
                                style={{ width: `${percentage}%` }}
                              />
                              <div className="relative flex items-center justify-between text-xs z-10 gap-2">
                                <span className="font-medium text-black/90 dark:text-white/90 truncate">{option.text}</span>
                                <div className="flex items-center gap-2 shrink-0">
                                  <span className="text-[11px] text-black/60 dark:text-white/60 font-mono">
                                    {percentage}%
                                  </span>
                                  <span className="text-[10px] text-black/45 dark:text-white/40 font-mono">
                                    ({option.votes})
                                  </span>
                                </div>
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}

        {/* ================= 2. NOTES TAB ================= */}
        {activeTab === 'notes' && (
          <div className="space-y-3 flex flex-col h-full">
            {/* Top Bar with Live Sync Status & Actions */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-black/70 dark:text-white/70">Shared notes</span>
                <span className="inline-flex items-center gap-1 text-[11px] text-black/45 dark:text-white/45">
                  <span className={`w-1.5 h-1.5 rounded-full ${
                    saveStatus === 'saving' ? 'bg-amber-400 animate-ping' : 'bg-emerald-500 dark:bg-emerald-400'
                  }`} />
                  {saveStatus === 'saving' ? 'Saving…' : 'Saved'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await copyText(notes);
                    if (ok && isMountedRef.current) {
                      setCopiedNotes(true);
                      if (copyTimeoutRef.current) clearTimeout(copyTimeoutRef.current);
                      copyTimeoutRef.current = setTimeout(() => {
                        if (isMountedRef.current) setCopiedNotes(false);
                      }, 2000);
                    }
                  }}
                  className="p-1.5 px-2.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-[11px] text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white flex items-center gap-1 transition-colors cursor-pointer border border-black/5 dark:border-white/5"
                  title="Copy to Clipboard"
                >
                  {copiedNotes ? <Check className="w-3 h-3 text-emerald-500 dark:text-emerald-400" /> : <Copy className="w-3 h-3" />}
                  <span>{copiedNotes ? 'Copied' : 'Copy'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadNotes}
                  className="p-1.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white transition-colors cursor-pointer border border-black/5 dark:border-white/5"
                  title="Download .md file"
                >
                  <Download className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Quick Markdown Formatting Chips */}
            {canEditNotes ? (
              <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar">
                <button
                  type="button"
                  onClick={() => insertTemplate(`## Agenda (${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })})\n- `)}
                  className="px-2.5 py-1 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/15 text-[10px] text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white flex items-center gap-1 cursor-pointer shrink-0 border border-black/5 dark:border-white/5"
                >
                  <ListOrdered className="w-2.5 h-2.5" />
                  <span>+ Agenda</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertTemplate(`- [ ] Action item: @`)}
                  className="px-2.5 py-1 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/15 text-[10px] text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white flex items-center gap-1 cursor-pointer shrink-0 border border-black/5 dark:border-white/5"
                >
                  <CheckSquare className="w-2.5 h-2.5" />
                  <span>+ Action</span>
                </button>
                <button
                  type="button"
                  onClick={() => insertTemplate(`- Decision: `)}
                  className="px-2.5 py-1 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/15 text-[10px] text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white flex items-center gap-1 cursor-pointer shrink-0 border border-black/5 dark:border-white/5"
                >
                  <Lightbulb className="w-2.5 h-2.5" />
                  <span>+ Decision</span>
                </button>
              </div>
            ) : (
              <div className="px-3 py-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.04] text-[11px] text-black/55 dark:text-white/55 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>View only</span>
              </div>
            )}

            {/* Live Shared Editor Area */}
            <div className="relative flex-1">
              <textarea
                value={notes}
                onChange={(e) => canEditNotes && handleNotesChange(e.target.value)}
                readOnly={!canEditNotes}
                className="w-full h-80 sm:h-96 bg-black/[0.04] dark:bg-black/40 border border-black/10 dark:border-white/10 rounded-2xl p-4 text-xs text-black/90 dark:text-white/90 font-mono leading-relaxed focus:outline-none focus:border-black/30 dark:focus:border-white/30 resize-none custom-scrollbar read-only:opacity-85"
                placeholder={canEditNotes ? 'Write meeting notes...' : 'No notes yet'}
                spellCheck={false}
              />
            </div>
          </div>
        )}

        {/* ================= 3. FILES TAB ================= */}
        {activeTab === 'files' && (
          <div className="space-y-4">
            {/* Drag & Drop Upload Zone */}
            {canUploadFiles ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDragging(false);
                  const droppedFile = e.dataTransfer.files?.[0];
                  if (droppedFile) handleFileUpload(droppedFile);
                }}
                className={`border-2 border-dashed rounded-2xl p-4 text-center transition-all ${
                  isDragging
                    ? 'border-black dark:border-white bg-black/10 dark:bg-white/10 scale-[0.99]'
                    : 'border-black/15 dark:border-white/15 hover:border-black/30 dark:hover:border-white/30 bg-black/[0.02] dark:bg-white/[0.02]'
                }`}
              >
                <label className="cursor-pointer block space-y-1">
                  <FolderUp className="w-6 h-6 text-black/60 dark:text-white/60 mx-auto mb-1" />
                  <div className="text-xs font-semibold text-black/90 dark:text-white/90">
                    {isUploading ? 'Uploading…' : 'Upload file'}
                  </div>
                  <div className="text-[11px] text-black/45 dark:text-white/45">
                    Drop a file or click to browse
                  </div>
                  <input
                    type="file"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f);
                      e.target.value = '';
                    }}
                    disabled={isUploading}
                    className="hidden"
                  />
                </label>
              </div>
            ) : (
              <div className="px-3 py-2.5 rounded-2xl bg-black/[0.03] dark:bg-white/[0.04] text-[11px] text-black/55 dark:text-white/55 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 shrink-0" />
                <span>Uploads disabled by host</span>
              </div>
            )}

            {/* Shared Files List */}
            <div className="space-y-2">
              <div className="text-xs text-black/55 dark:text-white/50 px-1">
                Files · {files.length}
              </div>

              {files.length === 0 ? (
                <div className="p-8 text-center rounded-2xl bg-black/[0.02] dark:bg-white/[0.02] space-y-1.5">
                  <Paperclip className="w-5 h-5 text-black/30 dark:text-white/30 mx-auto" />
                  <div className="text-xs font-medium text-black/70 dark:text-white/70">No files yet</div>
                </div>
              ) : (
                files.map((file) => (
                  <div
                    key={file.id}
                    className="p-3 rounded-2xl bg-black/[0.02] dark:bg-white/[0.03] border border-black/10 dark:border-white/10 hover:border-black/20 dark:hover:border-white/20 flex items-center justify-between transition-all group"
                  >
                    <div className="flex items-center gap-3 truncate pr-2">
                      <div className="w-8 h-8 rounded-xl bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center shrink-0">
                        {getFileIcon(file.name)}
                      </div>
                      <div className="truncate">
                        <div className="text-xs font-medium text-black dark:text-white truncate">
                          {file.name}
                        </div>
                        <div className="text-[10px] text-black/45 dark:text-white/40 flex items-center gap-1.5 mt-0.5">
                          <span>{file.size}</span>
                          <span>•</span>
                          <span>{file.sender}</span>
                          {file.timestamp && (
                            <>
                              <span>•</span>
                              <span>{file.timestamp}</span>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleDownloadFile(file)}
                        className="p-2 rounded-xl bg-black/10 dark:bg-white/10 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-black dark:text-white transition-colors cursor-pointer"
                        title={`Download ${file.name}`}
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>

                      {(isHostOrModerator || (userId && file.uploadedById === userId) || file.sender === userName || file.sender === 'You') && (
                        <button
                          type="button"
                          onClick={() => handleDeleteFile(file.id)}
                          className="p-2 rounded-xl hover:bg-red-500/20 text-black/40 dark:text-white/40 hover:text-red-500 dark:hover:text-red-400 transition-colors cursor-pointer"
                          title="Remove file"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </motion.aside>
  );
}
