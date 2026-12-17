import React from 'react';
import { Link, useLocation, useNavigate } from '@tryghost/admin-x-framework';
import { cn, formatNumber, LucideIcon } from '@tryghost/shade/utils';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@tryghost/shade/components';
import { Inline } from '@tryghost/shade/primitives';
import { useOpenGlobalSearch } from '@/global-search/global-search-context';
import { searchShortcutLabel } from '@/global-search/search-shortcut';
import {
  CUSTOMIZE_SITE_PATH,
  VIEW_SITE_PATH,
  useCanCustomizeSite,
  useIsCustomizingSite,
} from '@/view-site/api';
import { type FrameMrr, type FrameStat, formatStatChange, useFrameStats } from './use-frame-stats';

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
  active: boolean;
  shortcut: string;
  className?: string;
  children: React.ReactNode;
}

function PlaceTab({ to, active, shortcut, className, children }: PlaceTabProps) {
  return (
    <Link
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex h-full items-center transition-colors hover:text-white',
        LABEL,
        active ? 'text-white' : MUTED,
        className,
      )}
      title={shortcut}
      to={to}
    >
      {children}
    </Link>
  );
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

/** Today's date and the time, its colon blinking */
function Clock() {
  const [now, setNow] = React.useState(() => new Date());

  React.useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const date = now.toLocaleDateString('en-US', { month: 'long', day: 'numeric' });
  const hours = String(now.getHours()).padStart(2, '0');
  const minutes = String(now.getMinutes()).padStart(2, '0');

  return (
    <div className={cn('flex items-center gap-2', LABEL, MUTED)}>
      <span>{date}</span>
      <time dateTime={now.toISOString()}>
        {hours}
        <span className="motion-safe:animate-[admin-frame-blink_1s_infinite]">:</span>
        {minutes}
      </time>
    </div>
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

function StatTrend({ values, color }: { values: number[]; color: string }) {
  const min = Math.min(...values);
  const range = Math.max(...values) - min;
  const points = values
    .map((value, index) => {
      const x = 1 + (index * 158) / (values.length - 1);
      const y = range === 0 ? 26 : 48 - ((value - min) / range) * 44;
      return `${x},${y}`;
    })
    .join(' ');

  return (
    <svg aria-hidden="true" className="block w-40" fill="none" viewBox="0 0 160 52">
      <polygon fill={color} fillOpacity={0.1} points={`1,52 ${points} 159,52`} />
      <polyline
        points={points}
        stroke={color}
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth={1.5}
      />
    </svg>
  );
}

function Stat({
  label,
  to,
  trend,
  change,
  color,
  children,
}: {
  label: string;
  to: string;
  trend: number[];
  change: number | undefined;
  color: string;
  children: React.ReactNode;
}) {
  const location = useLocation();
  const percentage = formatStatChange(change);
  const description = `${label} ${change === undefined ? 'trend' : percentage} over the last 30 days`;
  const link = (
    <Link
      aria-description={trend.length >= 2 ? description : undefined}
      className={cn('group flex h-full items-center gap-1', LABEL)}
      to={to}
    >
      <span
        className={cn(
          'transition-colors group-hover:text-white group-data-[state=open]:text-white',
          MUTED,
        )}
      >
        {label}
      </span>
      <span className="text-white">{children}</span>
    </Link>
  );

  if (trend.length < 2) {
    return link;
  }

  // The frame persists across navigation. Discard open cards and pending hover timers.
  return (
    <HoverCard key={location.key} closeDelay={180} openDelay={250}>
      <HoverCardTrigger asChild>{link}</HoverCardTrigger>
      <HoverCardContent
        className="block w-auto rounded-lg border bg-background px-3 py-2 shadow-lg"
        collisionPadding={8}
        side="bottom"
        asChild
      >
        <Link aria-label={description} tabIndex={-1} to={to}>
          <Inline className="mb-2 text-sm text-muted-foreground" justify="between">
            Last 30 days
            <span
              className={cn(
                'font-medium tabular-nums',
                change !== undefined && change > 0 && 'text-state-success',
                change !== undefined && change < 0 && 'text-state-danger',
              )}
            >
              {percentage}
            </span>
          </Inline>
          <StatTrend color={color} values={trend} />
        </Link>
      </HoverCardContent>
    </HoverCard>
  );
}

/** The time, and the site's numbers linking to Analytics */
function SiteNumbers() {
  const stats = useFrameStats();

  return (
    <>
      <Clock />
      {stats.online !== null && (
        <Link className={cn('group flex h-full items-center gap-2', LABEL)} to="/analytics">
          <span aria-hidden="true" className="block size-2 bg-green" />
          <span className={cn('transition-colors group-hover:text-white', MUTED)}>
            {statText(stats.online, formatNumber)} Online
          </span>
        </Link>
      )}
      {stats.members !== null && (
        <Stat
          change={stats.memberChange}
          color="var(--chart-darkblue)"
          label="Members"
          to="/analytics/growth"
          trend={stats.memberTrend}
        >
          {statText(stats.members, formatNumber)}
        </Stat>
      )}
      {stats.mrr !== null && (
        <Stat
          change={stats.mrrChange}
          color="var(--chart-purple)"
          label="MRR"
          to="/analytics/growth?tab=mrr"
          trend={stats.mrrTrend}
        >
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
 * time and the site's numbers on the right. A three-column grid, so search
 * stays centred whatever is either side of it. On View site, the right side
 * customizes the site's design instead. When the numbers need more than
 * a third of the width, the search field gives them room to stay on one line.
 */
export function AdminFrameTopBar({ hidden = false }: { hidden?: boolean }) {
  const { pathname } = useLocation();
  const isViewSite = pathname === VIEW_SITE_PATH;
  const canCustomize = useCanCustomizeSite();
  // Closed around a full-screen surface, nothing shows where they'd lead
  usePlaceShortcuts(!hidden);

  return (
    <div
      className="grid h-full grid-cols-[1fr_minmax(0,1fr)_1fr] items-center whitespace-nowrap"
      data-testid="admin-frame-top-bar"
    >
      <nav aria-label="Places" className="flex h-full items-center gap-6 pl-6">
        <PlaceTab active={!isViewSite} className="font-semibold" shortcut="Option + 1" to="/">
          Ghost
        </PlaceTab>
        <PlaceTab active={isViewSite} shortcut="Option + 2" to={VIEW_SITE_PATH}>
          View site
        </PlaceTab>
      </nav>
      <div className="flex justify-center">
        <SearchPill />
      </div>
      <div className="flex h-full items-center justify-end gap-3 pr-6 pl-4 xl:gap-5">
        {isViewSite && canCustomize ? <CustomizeToggle /> : <SiteNumbers />}
        <HelpLink />
      </div>
    </div>
  );
}
