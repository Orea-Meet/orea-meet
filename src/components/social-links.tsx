import React from 'react';

export interface SocialLinkItem {
  id: 'facebook' | 'instagram';
  label: string;
  ariaLabel: string;
  href: string;
}

export const SOCIAL_LINKS: SocialLinkItem[] = [
  {
    id: 'facebook',
    label: 'Facebook',
    ariaLabel: 'Orea Meet on Facebook',
    href: 'https://facebook.com/oreameet',
  },
  {
    id: 'instagram',
    label: 'Instagram',
    ariaLabel: 'Orea Meet on Instagram',
    href: 'https://www.instagram.com/orea_meet',
  },
];

function FacebookIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M18 2h-3a5 5 0 0 0-5 5v3H7v4h3v8h4v-8h3l1-4h-4V7a1 1 0 0 1 1-1h3z" />
    </svg>
  );
}

function InstagramIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <rect width="20" height="20" x="2" y="2" rx="5" ry="5" />
      <path d="M16 11.37A4 4 0 1 1 12.63 8 4 4 0 0 1 16 11.37z" />
      <line x1="17.5" x2="17.51" y1="6.5" y2="6.5" />
    </svg>
  );
}

export const OPEN_SOURCE_URL = 'https://github.com/Orea-Meet/orea-meet';

function GitHubIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.08-1.25-.27-2.48-1-3.5.28-1.15.28-2.35 0-3.5 0 0-1 0-3 1.5-2.64-.5-5.36-.5-8 0C6 2 5 2 5 2c-.3 1.15-.3 2.35 0 3.5A5.403 5.403 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.39.49-.68 1.05-.85 1.65-.17.6-.22 1.23-.15 1.85v4" />
      <path d="M9 18c-4.51 2-5-2-7-2" />
    </svg>
  );
}

interface OpenSourceLinkProps {
  variant?: 'inline' | 'button';
  className?: string;
  iconClassName?: string;
}

export const OpenSourceLink: React.FC<OpenSourceLinkProps> = ({
  variant = 'inline',
  className = '',
  iconClassName = 'w-3.5 h-3.5',
}) => {
  if (variant === 'button') {
    return (
      <a
        href={OPEN_SOURCE_URL}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Orea Meet Open Source on GitHub"
        className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-black/10 dark:border-white/10 text-xs font-medium text-black/80 dark:text-white/80 hover:text-black dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:underline underline-offset-4 ${className}`.trim()}
      >
        <GitHubIcon className={iconClassName} />
        <span>Open Source</span>
      </a>
    );
  }

  return (
    <a
      href={OPEN_SOURCE_URL}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Orea Meet Open Source on GitHub"
      title="Open Source on GitHub"
      className={`inline-flex items-center gap-1.5 py-1 text-black/55 dark:text-white/55 hover:text-black dark:hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:underline ${className}`.trim()}
    >
      <GitHubIcon className={iconClassName} />
      <span>GitHub</span>
    </a>
  );
};

interface SocialLinksProps {
  showLabels?: boolean;
  className?: string;
  linkClassName?: string;
  iconClassName?: string;
}

export const SocialLinks: React.FC<SocialLinksProps> = ({
  showLabels = false,
  className = '',
  linkClassName = '',
  iconClassName = 'w-3.5 h-3.5',
}) => {
  return (
    <div className={`inline-flex items-center ${showLabels ? 'gap-2.5 flex-wrap' : 'gap-2.5'} ${className}`.trim()}>
      {SOCIAL_LINKS.map((item) => {
        const Icon = item.id === 'facebook' ? FacebookIcon : InstagramIcon;

        if (showLabels) {
          return (
            <a
              key={item.id}
              href={item.href}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={item.ariaLabel}
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 border border-black/10 dark:border-white/10 text-xs font-medium text-black/80 dark:text-white/80 hover:text-black dark:hover:text-white transition-colors focus-visible:outline-none focus-visible:underline underline-offset-4 ${linkClassName}`.trim()}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{item.label}</span>
            </a>
          );
        }

        return (
          <a
            key={item.id}
            href={item.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={item.ariaLabel}
            title={item.label}
            className={`inline-flex items-center justify-center p-1 text-black/45 dark:text-white/45 hover:text-black dark:hover:text-white transition-colors cursor-pointer focus-visible:outline-none focus-visible:underline ${linkClassName}`.trim()}
          >
            <Icon className={iconClassName} />
          </a>
        );
      })}
    </div>
  );
};
