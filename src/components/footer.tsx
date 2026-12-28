import React from 'react';
import { Link, useLocation } from 'react-router';
import { OpenSourceLink, SocialLinks } from './social-links';

interface FooterProps {
  variant?: 'compact' | 'full';
  overlay?: boolean;
  maxWidthClass?: string;
}

const FULL_NAV_LINKS = [
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
];

const COMPACT_NAV_LINKS = [
  { to: '/privacy', label: 'Privacy' },
  { to: '/terms', label: 'Terms' },
];

const CLOUDFLARE_GALILEO_URL = 'https://www.cloudflare.com/galileo/';

export const Footer: React.FC<FooterProps> = ({
  variant = 'compact',
  overlay = false,
  maxWidthClass = 'max-w-4xl',
}) => {
  const { pathname } = useLocation();
  const navLinks = variant === 'full' ? FULL_NAV_LINKS : COMPACT_NAV_LINKS;

  return (
    <footer
      role="contentinfo"
      className={`w-full ${variant === 'full' ? 'mt-auto' : 'z-10 relative'} ${maxWidthClass} mx-auto px-5 sm:px-8 ${
        variant === 'full' ? 'py-7' : 'pt-2 pb-5'
      } text-xs ${overlay ? 'pointer-events-none' : ''}`.trim()}
    >
      <div
        className={`pt-4 border-t border-black/[0.06] dark:border-white/[0.08] flex flex-col-reverse sm:flex-row items-center justify-between gap-3 sm:gap-6 ${
          overlay ? 'pointer-events-auto' : ''
        }`.trim()}
      >
        <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-[11px] text-black/45 dark:text-white/45">
          <span className="tabular-nums select-none whitespace-nowrap">
            © 2026 Orea Meet
          </span>
          <span aria-hidden="true" className="text-black/20 dark:text-white/20">·</span>
          <a
            href={CLOUDFLARE_GALILEO_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="hover:text-black dark:hover:text-white hover:underline underline-offset-4 transition-colors focus-visible:outline-none focus-visible:underline"
          >
            Protected by Cloudflare Project Galileo
          </a>
        </div>

        <nav
          aria-label="Footer navigation"
          className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[11px] text-black/55 dark:text-white/55 font-medium"
        >
          {navLinks.map((item) => {
            const isActive = pathname === item.to;
            return (
              <Link
                key={item.to}
                to={item.to}
                aria-current={isActive ? 'page' : undefined}
                className={`py-1 whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:underline underline-offset-4 ${
                  isActive
                    ? 'text-black dark:text-white font-semibold'
                    : 'hover:text-black dark:hover:text-white hover:underline'
                }`}
              >
                {item.label}
              </Link>
            );
          })}

          <OpenSourceLink />

          <span
            aria-hidden="true"
            className="h-3 w-px bg-black/12 dark:bg-white/15"
          />

          <SocialLinks />
        </nav>
      </div>
    </footer>
  );
};
