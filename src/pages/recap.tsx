import { useState, useEffect } from 'react';
import { useParams, useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { Check, Copy, ArrowLeft, Users, Clock, CheckCircle2 } from 'lucide-react';
import { Logo } from '../components/Logo';
import { GlassPanel } from '../components/panel';
import { ThemeToggle } from '../components/theme-toggle';
import { api } from '../lib/api';
import { Meeting } from '../types';
import { copyText } from '../utils/url';

export function MeetingRecap() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!id) {
      setLoadError('Meeting ID not provided');
      return;
    }
    setLoadError(null);
    api.getMeeting(id)
      .then(setMeeting)
      .catch((err) => {
        console.error(err);
        setLoadError(err?.message || 'Meeting recap not found');
      });
  }, [id]);

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#F5F5F7] dark:bg-[#0A0A0A] text-black dark:text-white flex flex-col items-center justify-center p-6 font-sans text-center gap-4">
        <p className="text-sm text-black/70 dark:text-white/70">{loadError}</p>
        <button
          type="button"
          onClick={() => navigate('/')}
          className="px-4 py-2 rounded-xl bg-black text-white dark:bg-white dark:text-black text-xs font-semibold hover:opacity-90 transition-opacity cursor-pointer"
        >
          Back to Home
        </button>
      </div>
    );
  }

  if (!meeting) {
    return (
      <div className="min-h-screen bg-[#F5F5F7] dark:bg-[#0A0A0A] text-black dark:text-white flex items-center justify-center font-sans">
        <div className="animate-pulse text-black/50 dark:text-white/50 text-sm">Loading meeting recap...</div>
      </div>
    );
  }

  const durationMin = Math.max(1, Math.round((meeting.durationSeconds || 0) / 60));

  const copyMarkdownMinutes = async () => {
    const formattedDate = meeting.createdAt ? new Date(meeting.createdAt).toLocaleDateString() : 'Today';
    const lines = [
      `# ${meeting.title} — Minutes & Decisions`,
      `**Date**: ${formattedDate} | **Duration**: ~${durationMin} mins`,
      '',
      `## Attendees (${meeting.attendance?.length || 0})`,
      ...(meeting.attendance || []).map(a => `- ${a.name} (${a.role}) - ${a.durationMinutes ?? durationMin}m`),
      '',
      `## Formal Decisions (${meeting.decisions?.length || 0})`,
      ...(meeting.decisions && meeting.decisions.length > 0
        ? meeting.decisions.map(d => `- **${d.topic}**: ${d.decision} *(Made by ${d.madeBy} at ${d.timestamp})*`)
        : ['- No formal decisions recorded.']),
      '',
      `## Action Items (${meeting.actions?.length || 0})`,
      ...(meeting.actions && meeting.actions.length > 0
        ? meeting.actions.map(act => `- [${act.completed ? 'x' : ' '}] ${act.task} (@${act.assignee}${act.dueDate ? `, Due: ${act.dueDate}` : ''})`)
        : ['- No open action items recorded.']),
      '',
      `## Agenda Items (${meeting.agenda?.length || 0})`,
      ...(meeting.agenda && meeting.agenda.length > 0
        ? meeting.agenda.map(ag => `- [${ag.completed ? 'x' : ' '}] ${ag.title} (${ag.durationMinutes}m)`)
        : ['- No agenda items recorded.']),
      ...(meeting.notes && meeting.notes.trim()
        ? ['', '## Collaborative Notes', meeting.notes.trim()]
        : [])
    ];

    const ok = await copyText(lines.join('\n'));
    if (ok) {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  };

  return (
    <div className="liquid-page-bg relative z-10 min-h-screen bg-[#F5F5F7] dark:bg-[#0A0A0A] text-black dark:text-white flex flex-col font-sans transition-colors duration-200">
      {/* Header */}
      <header className="p-4 sm:p-6 md:px-12 flex justify-between items-center border-b border-black/10 dark:border-white/5 gap-4">
        <div className="flex items-center gap-3 sm:gap-4">
          <button
            id="btn-recap-back"
            onClick={() => navigate('/')}
            className="w-9 h-9 sm:w-10 sm:h-10 rounded-full bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 flex items-center justify-center transition-colors text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white cursor-pointer"
          >
            <ArrowLeft className="w-4 h-4 sm:w-5 sm:h-5" />
          </button>
          <Logo size="md" />
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <ThemeToggle />
          <button
            id="btn-copy-minutes"
            onClick={copyMarkdownMinutes}
            className="flex items-center gap-2 px-3 sm:px-4 py-2 rounded-2xl bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/15 text-black dark:text-white font-medium text-xs sm:text-sm transition-all border border-black/10 dark:border-white/10 cursor-pointer"
          >
            {copied ? <Check className="w-3.5 h-3.5 sm:w-4 sm:h-4 text-green-500 dark:text-green-400" /> : <Copy className="w-3.5 h-3.5 sm:w-4 sm:h-4" />}
            <span>{copied ? 'Copied' : 'Copy Minutes'}</span>
          </button>
          <button
            id="btn-reenter-meeting"
            onClick={() => navigate(meeting.status === 'ended' ? '/' : `/join/${meeting.id}`)}
            className="px-4 sm:px-5 py-2 rounded-2xl bg-black text-white dark:bg-white dark:text-black font-semibold text-xs sm:text-sm hover:bg-neutral-800 dark:hover:bg-white/90 transition-all shadow-sm cursor-pointer"
          >
            {meeting.status === 'ended' ? 'Done' : 'Re-enter'}
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-4xl mx-auto w-full p-4 sm:p-6 md:py-12">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.4 }}
          className="space-y-6 sm:space-y-8"
        >
          {/* Hero title */}
          <div>
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xs text-black/50 dark:text-white/50 font-mono">Meeting ID: {meeting.id}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl md:text-4xl font-semibold tracking-tight text-black dark:text-white mb-2">
              {meeting.title}
            </h1>
            <div className="flex flex-wrap items-center gap-4 sm:gap-6 text-xs sm:text-sm text-black/60 dark:text-white/60">
              <span className="flex items-center gap-1.5">
                <Clock className="w-4 h-4 text-black/40 dark:text-white/40" />
                ~{durationMin} min duration
              </span>
              <span className="flex items-center gap-1.5">
                <Users className="w-4 h-4 text-black/40 dark:text-white/40" />
                {meeting.attendance?.length || meeting.participants?.length || 0} attendees
              </span>
            </div>
          </div>

          {/* Key Decisions */}
          <div className="space-y-3">
            <h2 className="text-xs uppercase tracking-wider text-black/50 dark:text-white/50 font-semibold flex items-center gap-2">
              <span>Formal Decisions Recorded</span>
              <span className="w-5 h-5 rounded-full bg-black/10 dark:bg-white/10 flex items-center justify-center text-[10px] text-black dark:text-white font-mono">
                {(meeting.decisions || []).length}
              </span>
            </h2>

            {(meeting.decisions || []).length === 0 ? (
              <GlassPanel className="p-5 text-sm text-black/50 dark:text-white/40 bg-white/70 dark:bg-white/[0.02] border-black/10 dark:border-white/5">
                No formal decisions recorded in this session.
              </GlassPanel>
            ) : (
              <div className="space-y-2.5">
                {(meeting.decisions || []).map((dec, idx) => (
                  <GlassPanel key={`recap_dec_${dec.id}_${idx}`} className="p-5 bg-white dark:bg-white/[0.03] border-black/10 dark:border-white/10 shadow-sm dark:shadow-none">
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-semibold text-black dark:text-white text-base">{dec.topic}</span>
                      <span className="text-xs text-black/40 dark:text-white/40">{dec.timestamp}</span>
                    </div>
                    <p className="text-black/80 dark:text-white/80 text-sm">{dec.decision}</p>
                    <div className="mt-2 text-xs text-black/40 dark:text-white/40">Recorded by {dec.madeBy}</div>
                  </GlassPanel>
                ))}
              </div>
            )}
          </div>

          {/* Action Items */}
          <div className="space-y-3">
            <h2 className="text-xs uppercase tracking-wider text-black/50 dark:text-white/50 font-semibold flex items-center gap-2">
              <span>Action Items</span>
              <span className="w-5 h-5 rounded-full bg-black/10 dark:bg-white/10 flex items-center justify-center text-[10px] text-black dark:text-white font-mono">
                {(meeting.actions || []).length}
              </span>
            </h2>

            {(meeting.actions || []).length === 0 ? (
              <GlassPanel className="p-5 text-sm text-black/50 dark:text-white/40 bg-white/70 dark:bg-white/[0.02] border-black/10 dark:border-white/5">
                No action items recorded.
              </GlassPanel>
            ) : (
              <div className="space-y-2">
                {(meeting.actions || []).map((act, idx) => (
                  <GlassPanel key={`recap_act_${act.id}_${idx}`} className="p-4 flex items-center justify-between bg-white dark:bg-white/[0.03] border-black/10 dark:border-white/10 shadow-sm dark:shadow-none">
                    <div className="flex items-center gap-3">
                      <div className={`w-5 h-5 rounded-md border flex items-center justify-center ${
                        act.completed ? 'bg-black text-white dark:bg-white dark:text-black border-transparent' : 'border-black/30 dark:border-white/30'
                      }`}>
                        {act.completed && <Check className="w-3.5 h-3.5" />}
                      </div>
                      <span className={`text-sm ${act.completed ? 'line-through text-black/40 dark:text-white/40' : 'text-black dark:text-white'}`}>
                        {act.task}
                      </span>
                    </div>
                    <div className="flex items-center gap-3 text-xs text-black/50 dark:text-white/50">
                      <span>@{act.assignee}</span>
                      <span className="px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/5">{act.dueDate}</span>
                    </div>
                  </GlassPanel>
                ))}
              </div>
            )}
          </div>

          {/* Agenda items covered */}
          <div className="space-y-3">
            <h2 className="text-xs uppercase tracking-wider text-black/50 dark:text-white/50 font-semibold">Agenda Progression</h2>
            {(meeting.agenda || []).length === 0 ? (
              <GlassPanel className="p-5 text-sm text-black/50 dark:text-white/40 bg-white/70 dark:bg-white/[0.02] border-black/10 dark:border-white/5">
                No agenda items recorded.
              </GlassPanel>
            ) : (
              <div className="space-y-2">
                {(meeting.agenda || []).map((ag, idx) => (
                  <GlassPanel key={`recap_ag_${ag.id}_${idx}`} className="p-4 flex items-center justify-between bg-white/70 dark:bg-white/[0.02] border-black/10 dark:border-white/5">
                    <div className="flex items-center gap-3">
                      <CheckCircle2 className={`w-4 h-4 ${ag.completed ? 'text-green-500 dark:text-green-400' : 'text-black/20 dark:text-white/20'}`} />
                      <span className="text-sm text-black dark:text-white font-medium">{ag.title}</span>
                    </div>
                    <span className="text-xs text-black/40 dark:text-white/40">{ag.durationMinutes} min · {ag.presenter}</span>
                  </GlassPanel>
                ))}
              </div>
            )}
          </div>

          {/* Collaborative Notes (if captured) */}
          {meeting.notes && meeting.notes.trim() && (
            <div className="space-y-3">
              <h2 className="text-xs uppercase tracking-wider text-black/50 dark:text-white/50 font-semibold">Collaborative Notes</h2>
              <GlassPanel className="p-5 bg-white dark:bg-white/[0.03] border-black/10 dark:border-white/10 shadow-sm dark:shadow-none">
                <pre className="whitespace-pre-wrap font-mono text-xs sm:text-sm text-black/85 dark:text-white/85 leading-relaxed">{meeting.notes}</pre>
              </GlassPanel>
            </div>
          )}

          {/* Polls Summary (if any) */}
          {meeting.polls && meeting.polls.length > 0 && (
            <div className="space-y-3">
              <h2 className="text-xs uppercase tracking-wider text-black/50 dark:text-white/50 font-semibold flex items-center gap-2">
                <span>Polls</span>
                <span className="w-5 h-5 rounded-full bg-black/10 dark:bg-white/10 flex items-center justify-center text-[10px] text-black dark:text-white font-mono">
                  {meeting.polls.length}
                </span>
              </h2>
              <div className="space-y-2.5">
                {meeting.polls.map((poll, idx) => {
                  const totalVotes = poll.options.reduce((sum, opt) => sum + (opt.votes || 0), 0);
                  return (
                    <GlassPanel key={`recap_poll_${poll.id}_${idx}`} className="p-4 sm:p-5 bg-white dark:bg-white/[0.03] border-black/10 dark:border-white/10 shadow-sm dark:shadow-none space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-black dark:text-white">{poll.question}</span>
                        <span className="text-xs text-black/45 dark:text-white/45 font-mono shrink-0">{totalVotes} vote{totalVotes === 1 ? '' : 's'}</span>
                      </div>
                      <div className="space-y-1.5">
                        {poll.options.map((opt) => {
                          const pct = totalVotes > 0 ? Math.round((opt.votes / totalVotes) * 100) : 0;
                          return (
                            <div key={opt.id} className="relative p-2 rounded-xl bg-black/[0.03] dark:bg-white/[0.03] border border-black/5 dark:border-white/5 overflow-hidden flex items-center justify-between text-xs">
                              <div className="absolute inset-y-0 left-0 bg-black/10 dark:bg-white/10" style={{ width: `${pct}%` }} />
                              <span className="relative z-10 text-black/85 dark:text-white/85 font-medium">{opt.text}</span>
                              <span className="relative z-10 text-black/55 dark:text-white/55 font-mono">{pct}% ({opt.votes})</span>
                            </div>
                          );
                        })}
                      </div>
                    </GlassPanel>
                  );
                })}
              </div>
            </div>
          )}

          {/* Attendance Log */}
          <div className="space-y-3">
            <h2 className="text-xs uppercase tracking-wider text-black/50 dark:text-white/50 font-semibold">Attendance Log</h2>
            <GlassPanel className="p-4 divide-y divide-black/5 dark:divide-white/5 bg-white dark:bg-white/[0.02] border-black/10 dark:border-white/5 shadow-sm dark:shadow-none">
              {((meeting.attendance && meeting.attendance.length) ? meeting.attendance : (meeting.participants || []).map(p => ({
                id: p.id,
                name: p.name,
                role: p.role,
                joinedAt: p.joinedAt,
                durationMinutes: durationMin
              }))).map((att, idx) => (
                <div key={`recap_att_${att.id}_${idx}`} className="py-2.5 flex items-center justify-between text-sm first:pt-0 last:pb-0">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-black/10 dark:bg-white/10 flex items-center justify-center text-xs font-medium text-black dark:text-white">
                      {att.name.charAt(0)}
                    </div>
                    <div>
                      <div className="font-medium text-black dark:text-white">{att.name}</div>
                      <div className="text-xs text-black/40 dark:text-white/40">{att.role}</div>
                    </div>
                  </div>
                  <div className="text-xs text-black/50 dark:text-white/50 text-right">
                    <div>Joined at {att.joinedAt}</div>
                    <div>{att.durationMinutes ?? durationMin} mins active</div>
                  </div>
                </div>
              ))}
            </GlassPanel>
          </div>
        </motion.div>
      </main>
    </div>
  );
}
