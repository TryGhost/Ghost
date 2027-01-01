import React from 'react';
import { Link, useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { getHomepageUrl, useBrowseSite } from '@tryghost/admin-x-framework/api/site';
import { cn, formatNumber, LucideIcon } from '@tryghost/shade/utils';
import { useOpenGlobalSearch } from '@/global-search/global-search-context';
import { searchShortcutLabel } from '@/global-search/search-shortcut';
import {
  CUSTOMIZE_SITE_PATH,
  VIEW_SITE_PATH,
  useCanCustomizeSite,
  useIsCustomizingSite,
} from '@/view-site/api';
import { type FrameMrr, type FrameStat, useFrameStats } from './use-frame-stats';

// Small caps, as in the Admin 7 vision
const LABEL = 'text-[10px] leading-none font-medium tracking-[0.04em] uppercase';
const MUTED = 'text-gray-600';

/** Option + 1 and Option + 2 switch between Ghost and View site. */
const PLACE_SHORTCUTS: Record<string, string> = {
  Digit1: '/',
  Digit2: '/site',
};

function isEditable(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

function usePlaceShortcuts(enabled: boolean) {
  const navigate = useNavigate();

  React.useEffect(() => {
    if (!enabled) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || event.metaKey || event.ctrlKey || event.shiftKey) {
        return;
      }
      // The physical key: on a Mac, Option + digit types a special character
      const to = PLACE_SHORTCUTS[event.code];
      if (to && !isEditable(event.target)) {
        event.preventDefault();
        navigate(to);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enabled, navigate]);
}

interface PlaceTabProps {
  to: string;
  href?: string;
  active: boolean;
  shortcut: string;
  className?: string;
  children: React.ReactNode;
}

function PlaceTab({ to, href, active, shortcut, className, children }: PlaceTabProps) {
  const navigate = useNavigate();
  const { pathname, search, hash } = useLocation();
  const props = {
    'aria-current': active ? 'page' : undefined,
    className: cn(
      'flex h-full items-center transition-colors hover:text-white',
      LABEL,
      active ? 'text-white' : MUTED,
      className,
    ),
    title: shortcut,
    children,
  } as const;

  if (!href) {
    return <Link {...props} to={to} />;
  }

  // Let the browser open the public URL in new tabs. Only plain clicks stay in Admin.
  function onClick(event: React.MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(to, { replace: pathname + search + hash === to });
  }

  return <a {...props} href={href} onClick={onClick} />;
}

function SearchPill() {
  const openGlobalSearch = useOpenGlobalSearch();

  if (!openGlobalSearch) {
    return null;
  }

  return (
    <button
      className={cn(
        'flex h-7 w-full max-w-[480px] cursor-pointer items-center gap-2 rounded-full border border-white/10 bg-white/6 px-3 backdrop-blur-sm transition-colors hover:bg-white/10',
        'shadow-[inset_0_1px_0_color-mix(in_oklab,var(--color-white)_8%,transparent),inset_0_-1px_0_color-mix(in_oklab,var(--color-black)_20%,transparent)]',
      )}
      title="Search"
      type="button"
      onClick={openGlobalSearch}
    >
      <LucideIcon.Search className={cn('size-3.5 shrink-0', MUTED)} strokeWidth={1.75} />
      <span className={cn('flex-1 text-left', LABEL, MUTED)}>Search</span>
      <span className={cn(LABEL, MUTED)}>{searchShortcutLabel}</span>
    </button>
  );
}

/** A number, or a dash while it loads */
function statText<T>(stat: FrameStat<T>, format: (value: T) => string): string {
  return stat === undefined || stat === null ? '–' : format(stat);
}

function formatMrr({ amount, currency }: FrameMrr): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: 0,
    }).format(amount / 100);
  } catch {
    // Not a currency Intl knows
    return `${formatNumber(Math.round(amount / 100))} ${currency.toUpperCase()}`;
  }
}

function Stat({ label, to, children }: { label: string; to: string; children: React.ReactNode }) {
  return (
    <Link className={cn('group flex h-full items-center gap-1', LABEL)} to={to}>
      <span className={cn('transition-colors group-hover:text-white', MUTED)}>{label}</span>
      <span className="text-white">{children}</span>
    </Link>
  );
}

/** The site's numbers linking to Analytics */
function SiteNumbers() {
  const stats = useFrameStats();
  // At 45°, an 18.75% repeat spans 3px along each edge of the 8px square.
  const visitorIndicator =
    stats.online === 0
      ? 'bg-[repeating-linear-gradient(-45deg,var(--color-gray-800)_50%_53.125%,var(--color-gray-950)_56.25%_62.5%,var(--color-gray-800)_65.625%_68.75%)]'
      : 'bg-green';

  return (
    <>
      {stats.online !== null && (
        <Link className={cn('group flex h-full items-center gap-2', LABEL)} to="/analytics">
          <span aria-hidden="true" className={cn('block size-2', visitorIndicator)} />
          <span className={cn('transition-colors group-hover:text-white', MUTED)}>
            {statText(stats.online, formatNumber)} Online
          </span>
        </Link>
      )}
      {stats.members !== null && (
        <Stat label="Members" to="/analytics/growth">
          {statText(stats.members, formatNumber)}
        </Stat>
      )}
      {stats.mrr !== null && (
        <Stat label="MRR" to="/analytics/growth?tab=mrr">
          {statText(stats.mrr, formatMrr)}
        </Stat>
      )}
    </>
  );
}

/** Opens View site's Customize panel, or closes it again. */
function CustomizeToggle() {
  const customizing = useIsCustomizingSite();

  return (
    <Link
      aria-pressed={customizing}
      className={cn(
        'flex h-full items-center transition-colors hover:text-white',
        LABEL,
        customizing ? 'text-white' : MUTED,
      )}
      to={customizing ? VIEW_SITE_PATH : CUSTOMIZE_SITE_PATH}
    >
      Customize
    </Link>
  );
}

/**
 * Help, on every screen with the frame, Settings included. Marked for a host
 * script that provides in-app support, as the other Help links are.
 */
function HelpLink() {
  return (
    <a
      aria-label="Help"
      className={cn('flex h-full items-center transition-colors hover:text-white', MUTED)}
      data-ghost-help=""
      href="https://ghost.org/help?utm_source=admin&utm_campaign=help"
      rel="noopener noreferrer"
      target="_blank"
      title="Help"
    >
      <LucideIcon.HelpCircle className="size-4" strokeWidth={2} />
    </a>
  );
}

/**
 * The frame's top bar: places on the left, search in the middle, and the
 * site's numbers on the right. A three-column grid, so search
 * stays centred whatever is either side of it. On View site, the right side
 * customizes the site's design instead.
 */
export function AdminFrameTopBar({ hidden = false }: { hidden?: boolean }) {
  const { pathname } = useLocation();
  const { data } = useBrowseSite();
  const isViewSite = pathname === VIEW_SITE_PATH;
  const canCustomize = useCanCustomizeSite();
  // Closed around a full-screen surface, nothing shows where they'd lead
  usePlaceShortcuts(!hidden);

  return (
    <div className="grid h-full grid-cols-3 items-center" data-testid="admin-frame-top-bar">
      <nav aria-label="Places" className="flex h-full items-center gap-6 pl-6">
        <PlaceTab active={!isViewSite} className="font-semibold" shortcut="Option + 1" to="/">
          Ghost
        </PlaceTab>
        <PlaceTab
          active={isViewSite}
          href={data && `${getHomepageUrl(data.site)}?admin_toolbar=0`}
          shortcut="Option + 2"
          to={VIEW_SITE_PATH}
        >
          View site
        </PlaceTab>
      </nav>
      <div className="flex justify-center">
        <SearchPill />
      </div>
      <div className="flex h-full items-center justify-end gap-5 pr-6">
        {isViewSite && canCustomize ? <CustomizeToggle /> : <SiteNumbers />}
        <HelpLink />
      </div>
    </div>
  );
}
