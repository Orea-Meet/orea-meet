import { Link } from 'react-router';
import { motion } from 'motion/react';
import { ArrowLeft, FileText, ShieldAlert, Scale, CheckCircle2, UserX, BookOpen } from 'lucide-react';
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

export function Terms() {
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
              Terms &amp; Conditions
            </h1>
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-black/55 dark:text-white/55">
              <span className="font-mono tabular-nums">Effective: December 20, 2026</span>
              <span aria-hidden="true">·</span>
              <Link to="/privacy" className={linkClass}>
                Privacy Policy
              </Link>
              <span aria-hidden="true">·</span>
              <ExtLink href={`${DOC_BASE}/LICENSE`}>LICENSE</ExtLink>
              <span aria-hidden="true">·</span>
              <ExtLink href={`${DOC_BASE}/TRADEMARKS.md`}>TRADEMARKS.md</ExtLink>
              <span aria-hidden="true">·</span>
              <a href="mailto:orea@xps-global.site" className={linkClass}>
                orea@xps-global.site
              </a>
            </div>
          </div>

          {/* Core Summary */}
          <div className="p-5 sm:p-6 rounded-xl bg-white dark:bg-[#121215] border border-black/10 dark:border-white/10 space-y-2.5">
            <div className="flex items-center gap-2.5 text-black dark:text-white font-semibold text-sm">
              <Scale className="w-4 h-4 text-black/60 dark:text-white/60 shrink-0" />
              <span>Agreement Summary</span>
            </div>
            <p className="text-sm text-black/75 dark:text-white/75 leading-relaxed">
              The official Orea Meet hosted service at{' '}
              <ExtLink href="https://orea.xps-global.site">orea.xps-global.site</ExtLink> is stewarded by project founders Z. Hasan (MD Zahidul Hasan Khan) and Fardin Elham Siam under the XPS project identity (see{' '}
              <ExtLink href={`${DOC_BASE}/GOVERNANCE.md`}>GOVERNANCE.md</ExtLink>). By using the official service, you agree to these Terms &amp; Conditions and our{' '}
              <Link to="/privacy" className={linkClass}>Privacy Policy</Link>. To create a registered account or sign in via third-party providers, you must meet the age of majority in your jurisdiction or use the service with verifiable parent or legal-guardian consent.
            </p>
          </div>

          {/* Section 1 */}
          <section id="acceptable-use" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <CheckCircle2 className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                1. Acceptable Use &amp; Conduct
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>You agree to use Orea Meet lawfully and respectfully. You must not:</p>
              <ul className="list-disc pl-5 space-y-2">
                <li>Disrupt or interfere with ongoing meeting sessions, signaling, or infrastructure.</li>
                <li>Harass, intimidate, or impersonate other participants, hosts, or the official project.</li>
                <li>Attempt to bypass room security controls, waiting rooms, or passcode protections.</li>
                <li>Use automated scripts or bots to spam meeting links or exhaust service capacity.</li>
                <li>
                  Perform unauthorized security testing or denial-of-service attacks against the official service. Report vulnerabilities privately via{' '}
                  <ExtLink href={`${REPO_URL}/security/advisories/new`}>GitHub Security Advisories</ExtLink> as outlined in{' '}
                  <ExtLink href={`${DOC_BASE}/SECURITY.md`}>SECURITY.md</ExtLink>.
                </li>
              </ul>
            </div>
          </section>

          {/* Section 2 */}
          <section id="accounts-deletion" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <UserX className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                2. Accounts, Sessions &amp; Deletion
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                You may join as a guest (no account required; inactive guest sessions expire after 72 hours) or optionally sign in via{' '}
                <ExtLink href="https://policies.google.com/terms">Google Sign-In</ExtLink> or{' '}
                <ExtLink href="https://xps-global.site">Xaccount</ExtLink> from the{' '}
                <Link to="/login" className={linkClass}>sign-in page</Link>. You are responsible for activity conducted through your active sessions.
              </p>
              <p>
                Users and guests may delete their account at any time using <strong className="text-black dark:text-white">Delete</strong> in the <strong className="text-black dark:text-white">Profile</strong> modal (<code className={codeClass}>DELETE /api/user</code>) or by emailing{' '}
                <a href="mailto:orea@xps-global.site" className={linkClass}>orea@xps-global.site</a>. Primary live-database removal is transactional and immediate, while backup or secondary log expiration may take longer as detailed in our{' '}
                <Link to="/privacy#retention-deletion" className={linkClass}>Privacy Policy</Link>.
              </p>
            </div>
          </section>

          {/* Section 3 */}
          <section id="room-authority" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <ShieldAlert className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                3. Room Authority &amp; Moderation
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                Meeting hosts control access within their rooms, including enabling waiting rooms, setting passcodes, locking meetings, muting participants, and removing disruptive attendees at their discretion.
              </p>
              <p>
                You retain ownership of chat messages, shared notes, files, and whiteboard content you share in a meeting, granting Orea Meet only the limited technical right to transmit and temporarily store that data for authorized participants during active sessions and recap windows. Public feature suggestions submitted on{' '}
                <Link to="/ideas" className={linkClass}>Ideas</Link> may be used to improve the open-source project and are anonymized to <code className={codeClass}>Deleted User</code> if you delete your account.
              </p>
            </div>
          </section>

          {/* Section 4 */}
          <section id="availability" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <Scale className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                4. Service Availability &amp; Warranties
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                Orea Meet is provided on an &ldquo;AS IS&rdquo; and &ldquo;AS AVAILABLE&rdquo; basis without warranties of uninterrupted or error-free operation. The official service hosting provider and deployment topology are selected by the operator and are not established by this repository. Availability and latency may vary with network conditions and the limits of services configured for a deployment.
              </p>
            </div>
          </section>

          {/* Section 5 */}
          <section id="license-trademarks" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <BookOpen className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                5. Open-Source License &amp; Trademarks
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                Copying, modifying, self-hosting, and redistributing the Orea Meet source code are governed separately by the{' '}
                <ExtLink href="https://www.gnu.org/licenses/agpl-3.0.html">GNU Affero General Public License v3.0</ExtLink> (
                <code className={codeClass}>AGPL-3.0-only</code>; see{' '}
                <ExtLink href={`${DOC_BASE}/LICENSE`}>LICENSE</ExtLink>). Third-party software notices are documented in{' '}
                <ExtLink href={`${DOC_BASE}/THIRD_PARTY_NOTICES.md`}>THIRD_PARTY_NOTICES.md</ExtLink>.
              </p>
              <p>
                The Orea Meet name and logos are governed separately by{' '}
                <ExtLink href={`${DOC_BASE}/TRADEMARKS.md`}>TRADEMARKS.md</ExtLink>. Independent deployments must use their own branding, operate under their own terms and privacy policies, and must not misrepresent themselves as the official Orea Meet service. Report branding misuse to{' '}
                <a href="mailto:orea@xps-global.site" className={linkClass}>orea@xps-global.site</a>.
              </p>
            </div>
          </section>

          {/* Section 6 */}
          <section id="modifications" className="space-y-3.5">
            <div className="flex items-center gap-3">
              <div className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 flex items-center justify-center text-black/80 dark:text-white/80 shrink-0">
                <FileText className="w-4 h-4" />
              </div>
              <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
                6. Changes to These Terms
              </h2>
            </div>
            <div className="pl-11 space-y-3 text-sm text-black/70 dark:text-white/70 leading-relaxed">
              <p>
                We may revise these Terms &amp; Conditions as Orea Meet evolves, updating the effective date above. Continued use of the official service after updates take effect constitutes acceptance of the revised terms. Project governance and contribution terms are documented in{' '}
                <ExtLink href={`${DOC_BASE}/GOVERNANCE.md`}>GOVERNANCE.md</ExtLink> and{' '}
                <ExtLink href={`${DOC_BASE}/CONTRIBUTING.md`}>CONTRIBUTING.md</ExtLink>.
              </p>
              <p>
                Please contact <a href="mailto:orea@xps-global.site" className={linkClass}>orea@xps-global.site</a> first to resolve any dispute informally. Nothing in these terms limits non-waivable rights under applicable consumer law. Because formal governing-law, venue, and binding commercial contract terms remain pending review by qualified legal counsel (with appropriate adult/guardian involvement for project governance), consult counsel before relying on these terms as a finalized commercial legal agreement.
              </p>
            </div>
          </section>

          {/* Section 7 */}
          <section id="contact" className="space-y-4 pt-6 border-t border-black/10 dark:border-white/10">
            <h2 className="text-lg sm:text-xl font-semibold text-black dark:text-white tracking-tight">
              7. Contact
            </h2>
            <p className="text-sm text-black/70 dark:text-white/70 leading-relaxed">
              For questions about these Terms &amp; Conditions, email{' '}
              <a href="mailto:orea@xps-global.site" className={linkClass}>orea@xps-global.site</a>.
              You can also review our{' '}
              <Link to="/privacy" className={linkClass}>Privacy Policy</Link> or return to{' '}
              <Link to="/" className={linkClass}>Home</Link>.
            </p>
            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <OpenSourceLink variant="button" />
              <SocialLinks showLabels />
            </div>
          </section>
        </motion.div>
      </main>

      <Footer variant="full" maxWidthClass="max-w-4xl" />
    </div>
  );
}
