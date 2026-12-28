import { Link } from 'react-router';
import { motion } from 'motion/react';
import { ArrowLeft, Lock, EyeOff, Server, Database, UserCheck, Shield } from 'lucide-react';
import { Logo } from '../components/Logo';
import { ThemeToggle } from '../components/theme-toggle';
import { SocialLinks, OpenSourceLink } from '../components/social-links';
import { Footer } from '../components/footer';

const REPO_URL = 'https://github.com/Orea-Meet/orea-meet';
const DOC_BASE = `${REPO_URL}/blob/main`;

const linkClass =
  'text-black dark:text-white underline decoration-black/30 dark:decoration-white/30 hover:decoration-black dark:hover:decoration-white underline-offset-4 transition-colors';

const codeClass =
  'text-xs bg-black/[0.05] dark:bg-white/10 px-1.5 py-0.5 rounded font-mono';

function ExtLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
      {children}
    </a>
  );
}

export function Privacy() {
  return (
    <div className="liquid-page-bg relative z-10 min-h-screen bg-[#F5F5F7] dark:bg-[#09090b] text-black dark:text-white flex flex-col font-sans selection:bg-black/10 dark:selection:bg-white/20 transition-colors duration-200">
      {/* Header */}
      <header className="sticky top-0 z-30 bg-white/80 dark:bg-[#09090b]/80 backdrop-blur-xl border-b border-black/10 dark:border-white/10 px-4 sm:px-8 py-4">
        <div className="max-w-4xl mx-auto flex items-center justify-between gap-4">
          <Link to="/" className="flex items-center gap-2 hover:opacity-90 transition-opacity shrink-0">
            <Logo size="sm" />
          </Link>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            <ThemeToggle />
            <Link
              to="/"
              className="flex items-center gap-2 text-xs font-medium text-black/70 dark:text-white/70 hover:text-black dark:hover:text-white bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-black/10 dark:border-white/10 px-3.5 py-2 rounded-lg transition-colors whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Home</span>
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 w-full max-w-4xl mx-auto px-4 sm:px-8 py-10 sm:py-12">
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
          className="space-y-9"
        >
          {/* Page Title */}
          <div className="border-b border-black/10 dark:border-white/10 pb-7 space-y-3">
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-black dark:text-white">
              Privacy Policy
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-black/55 dark:text-white/55">
              <span className="font-mono tabular-nums">Effective: December 20, 2026</span>
              <span aria-hidden="true">·</span>
              <Link to="/terms" className={linkClass}>
                Terms &amp; Conditions
              </Link>
              <span aria-hidden="true">·</span>
              <ExtLink href={`${DOC_BASE}/PRIVACY.md`}>PRIVACY.md</ExtLink>
              <span aria-hidden="true">·</span>
              <ExtLink href={`${DOC_BASE}/SECURITY.md`}>SECURITY.md</ExtLink>
              <span aria-hidden="true">·</span>
              <a href="mailto:orea@xps-global.site" className={linkClass}>
                orea@xps-global.site
              </a>
            </div>
          </div>

          {/* Core Summary */}
          <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#121215] border border-black/10 dark:border-white/10 space-y-2.5">
            <div className="flex items-center gap-2.5 text-black dark:text-white font-semibold text-sm">
              <Lock className="w-4 h-4 text-black/60 dark:text-white/60 shrink-0" />
              <span>Our Core Commitment</span>
            </div>
            <p className="text-sm text-black/75 dark:text-white/75 leading-relaxed">
              This policy applies to the official Orea Meet deployment at{' '}
              <ExtLink href="https://orea.xps-global.site">orea.xps-global.site</ExtLink>. Orea Meet prioritizes peer-to-peer media transmission, minimal data retention, and zero commercial exploitation of meeting data.
            </p>
            <p className="text-sm text-black/70 dark:text-white/70 leading-relaxed">
              The official hosting provider and deployment topology are selected by the operator and are not established by this repository. Software licensing is governed separately by{' '}
              <ExtLink href={`${DOC_BASE}/LICENSE`}>LICENSE</ExtLink> (
              <ExtLink href="https://www.gnu.org/licenses/agpl-3.0.html">AGPL-3.0-only</ExtLink>).
            </p>
          </div>

          {/* Section 1 */}
          <section id="media-encryption" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <EyeOff className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                1. Real-Time Media &amp; WebRTC Encryption
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                Audio, video, and screen-sharing streams use WebRTC (DTLS/SRTP) with fail-closed <strong className="text-black dark:text-white">client-side AES-128-GCM media frame encryption</strong> (<code className={codeClass}>RTCRtpScriptTransform</code>). Peers exchange ephemeral <strong className="text-black dark:text-white">ECDH P-256</strong> public keys and wrap the room media key using <strong className="text-black dark:text-white">HKDF-SHA-256</strong> through a deterministic room-key coordinator so plaintext room keys are never sent through signaling. If encryption fails or a key is unavailable, frames are dropped rather than sent unencrypted. Compare <strong className="text-black dark:text-white">128-bit safety codes</strong> in in-call Settings to detect active signaling-server interception.
              </p>
              <p>
                The client is configured by default to contact Cloudflare STUN (<code className={codeClass}>stun:stun.cloudflare.com:3478</code>) and Google STUN (<code className={codeClass}>stun:stun.l.google.com:19302</code> and <code className={codeClass}>stun:stun1.l.google.com:19302</code>) to discover network paths. These services can receive network addresses and connection metadata. In mesh mode, media is exchanged between participants; optional TURN relays may carry media when configured and needed. TURN can use Cloudflare Calls or a service selected by the operator. Cloudflare Calls SFU is also optional and may route media for meetings above four participants when configured. Orea Meet has no call-recording feature. Provider retention and regional handling are not established here. Full technical details are published in{' '}
                <ExtLink href={`${DOC_BASE}/SECURITY.md`}>SECURITY.md</ExtLink>.
              </p>
            </div>
          </section>

          {/* Section 2 */}
          <section id="information-collected" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <UserCheck className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                2. Information We Collect
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>We process only the minimum operational metadata required to run Orea Meet:</p>
              <ul className="list-disc pl-5 space-y-2">
                <li>
                  <strong className="text-black dark:text-white">Account Information:</strong> When you optionally sign in with Google (see the{' '}
                  <ExtLink href="https://policies.google.com/privacy">Google Privacy Policy</ExtLink>) or Xaccount (
                  <ExtLink href="https://xps-global.site">xps-global.site</ExtLink>), we store your display name, email address (when provided), and avatar URL to verify account ownership and manage room hosts. Joining as a guest requires no email or external account.
                </li>
                <li>
                  <strong className="text-black dark:text-white">Meeting Metadata:</strong> Room identifiers, titles, participant display names, salted <code className={codeClass}>scrypt</code> passcode hashes (never plaintext server-side), and room controls (waiting room, lock state) required for active session management. The current join form does not create password-bearing links, but the app accepts a legacy <code className={codeClass}>?pw=</code> query parameter and replaces the URL after page load. That legacy password can briefly appear in the URL.
                </li>
                <li>
                  <strong className="text-black dark:text-white">Local Storage &amp; Bundled Assets:</strong> Microphone, speaker, camera, and theme choices are stored locally in your browser&apos;s <code className={codeClass}>localStorage</code>. Fonts and icons are bundled internally with no third-party font CDN requests (see{' '}
                  <ExtLink href={`${DOC_BASE}/THIRD_PARTY_NOTICES.md`}>THIRD_PARTY_NOTICES.md</ExtLink>).
                </li>
                <li>
                  <strong className="text-black dark:text-white">Sign-In &amp; Join Storage:</strong> Your session bearer token and cached profile are stored in browser <code className={codeClass}>localStorage</code> to keep you signed in across reloads. Logout and account deletion call code that removes these values. A meeting password entered through the current join flow may temporarily exist in both <code className={codeClass}>sessionStorage</code> and React Router <code className={codeClass}>location.state</code>. The app removes its session storage entry after a successful join or when the waiting request is cancelled. Direct join handling removes it for several denied, terminal, missing-meeting, and password-error responses, but waiting-room polling and approval failures do not consistently clear it; transient failures can also retain it for retry. Clearing <code className={codeClass}>sessionStorage</code> does not necessarily clear browser history state, so a prior navigation entry may retain a copy. Scripts running on this site can access browser storage and same-origin history state.
                </li>
              </ul>
            </div>
          </section>

          {/* Section 3 */}
          <section id="retention-deletion" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <Server className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                3. Data Retention, Deletion &amp; Backups
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                <strong className="text-black dark:text-white">Primary Database Deletion (Immediate &amp; Transactional):</strong> Account data (display name, email when provided, avatar URL, and active sessions) is retained only while your account exists. Users and guests can click <strong className="text-black dark:text-white">Delete</strong> inside the <strong className="text-black dark:text-white">Profile</strong> modal (<code className={codeClass}>DELETE /api/user</code>) to transactionally remove their account record, active sessions, WebSocket connections, and any matching <code className={codeClass}>newsletter_subscriptions</code> rows stored in <strong className="text-black dark:text-white">Orea Meet&apos;s own database</strong> (no separate third-party newsletter provider is used; no public newsletter sign-up form is currently active in the UI). Community idea authorship is anonymized to <code className={codeClass}>Deleted User</code>, and meeting-note author references are cleared in the same transaction. You may also send verified deletion requests to{' '}
                <a href="mailto:orea@xps-global.site" className={linkClass}>orea@xps-global.site</a>.
              </p>
              <p>
                <strong className="text-black dark:text-white">Ephemerality &amp; Backup Expiration (May Take Longer):</strong> Live calls are unrecorded. Post-meeting recaps remain accessible only to authorized room members until automatic cleanup (24 hours after meeting end by default). Guest sessions expire after 72 hours of inactivity. Production account, meeting, collaboration, and uploaded-file data use PostgreSQL configured through <code className={codeClass}>DATABASE_URL</code>. The database provider, hosting provider, storage region, and backup rotation schedule are selected by the operator and are not established by this repository. Deletion from the primary live database does not establish when any operator-managed backups or secondary logs expire. Security audit logs prune after 30 days by default.
              </p>
              <p>
                <strong className="text-black dark:text-white">External Services:</strong> Google sign-in is optional; when used, the browser loads Google&apos;s sign-in client and the server verifies the returned credential with Google. Xaccount OAuth uses <ExtLink href="https://xps-global.site">xps-global.site</ExtLink>; the login screen also requests its logo from that host. The repository does not establish whether Xaccount and Orea Meet share an operator. PostgreSQL is required in production, but its provider and operator depend on deployment configuration. No hosting provider or deployment topology is established by this repository. The codebase contains no configured third-party analytics, error-reporting, email-sending, or external object-storage integration; uploaded files use database-backed storage.
              </p>
            </div>
          </section>

          {/* Section 4 */}
          <section id="sharing-audit" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <Database className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                4. Third-Party Sharing, Tracking &amp; Audit Logs
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                On the official Orea Meet service, we strictly prohibit selling, renting, licensing, brokering, trading, or commercially exploiting personal meeting data—including participant names, emails, session metadata, chat messages, notes, polls, or shared files. We include no runtime third-party advertising trackers or behavioral analytics scripts, and we do not use meeting data for AI/LLM training.
              </p>
              <p>
                For security and abuse prevention, Orea Meet maintains an internal security audit log (durable <code className={codeClass}>0600</code> persistence enabled by default in production unless set to <code className={codeClass}>AUDIT_LOG_FILE=off</code>; stdout mirroring is disabled by default). Logs record timestamps, event names, and applicable actor, IP, or meeting identifiers—never passwords, tokens, emails, messages, or media. Audit logs are retained for 30 days by default (<code className={codeClass}>AUDIT_LOG_RETENTION_DAYS</code>).
              </p>
              <p>
                Independent deployments operated under{' '}
                <ExtLink href="https://www.gnu.org/licenses/agpl-3.0.html">AGPL-3.0-only</ExtLink> are solely responsible for their own hosting, privacy policies, and log retention, and must comply with{' '}
                <ExtLink href={`${DOC_BASE}/TRADEMARKS.md`}>TRADEMARKS.md</ExtLink>.
              </p>
            </div>
          </section>

          {/* Section 5 */}
          <section id="security-contact" className="space-y-4 pt-6 border-t border-black/10 dark:border-white/10">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <Shield className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                5. Security Reporting &amp; Contact
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                For privacy inquiries or data deletion requests, email{' '}
                <a href="mailto:orea@xps-global.site" className={linkClass}>orea@xps-global.site</a>.
              </p>
              <p>
                Report security vulnerabilities privately via{' '}
                <ExtLink href={`${REPO_URL}/security/advisories/new`}>GitHub Security Advisories</ExtLink> (see{' '}
                <ExtLink href={`${DOC_BASE}/SECURITY.md`}>SECURITY.md</ExtLink>). Complete database sub-processor verification and formal statutory privacy disclosures remain subject to deployment confirmation and qualified legal counsel review before treating this page as a finished commercial legal notice. You can also review our{' '}
                <Link to="/terms" className={linkClass}>Terms &amp; Conditions</Link> or return to{' '}
                <Link to="/" className={linkClass}>Home</Link>.
              </p>
              <div className="flex flex-wrap items-center gap-2.5 pt-2">
                <OpenSourceLink variant="button" />
                <SocialLinks showLabels />
              </div>
            </div>
          </section>
        </motion.div>
      </main>

      <Footer variant="full" maxWidthClass="max-w-4xl" />
    </div>
  );
}
