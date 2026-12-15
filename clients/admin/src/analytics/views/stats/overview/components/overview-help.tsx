import { Grid, Inline, Stack } from '@tryghost/shade/primitives';
import { LucideIcon, cn } from '@tryghost/shade/utils';
import type { ReactNode } from 'react';
import { analyticsGuide, distributionGuide } from './overview-guides';

const illustrationClass = 'w-1/3 max-w-48 shrink-0 self-end @max-[370px]/guide:w-28';

function AnalyticsIllustration() {
  return (
    <svg aria-hidden="true" className={illustrationClass} fill="currentColor" viewBox="0 0 180 152">
      <path d="M37 33h92v119H37z" opacity=".13" />
      <path d="M10 87h148v65H10z" opacity=".23" />
      <rect className="fill-background" height="116" rx="3" width="118" x="22" y="46" />
      <path d="M35 60h34v5H35z" opacity=".27" />
      <path d="M35 70h52v3H35z" opacity=".12" />
      <path
        d="M35 120h9v32h-9zm14-11h9v43h-9zm14 5h9v38h-9zm14-18h9v56h-9zm14 7h9v49h-9z"
        opacity=".18"
      />
      <path d="M105 88h9v64h-9z" opacity=".41" />
      <path d="M119 77h9v75h-9z" opacity=".74" />
      <circle className="fill-background" cx="138" cy="48" r="31" />
      <path d="M136 23a25 25 0 1 0 27 27h-27Z" opacity=".24" />
      <path d="M139 22v25h25a25 25 0 0 0-25-25Z" opacity=".83" />
    </svg>
  );
}

function DistributionIllustration() {
  return (
    <svg aria-hidden="true" className={illustrationClass} fill="currentColor" viewBox="0 0 180 152">
      <circle cx="90" cy="106" opacity=".07" r="81" />
      <circle cx="90" cy="106" opacity=".10" r="63" />
      <circle cx="90" cy="106" opacity=".14" r="45" />
      <circle className="fill-background" cx="90" cy="106" r="27" />
      <path d="M75 96h30l-15 11Zm0 3 15 11 15-11v17H75Z" opacity=".85" />
      <circle cx="33" cy="133" r="5" />
      <circle cx="143" cy="72" r="6" />
      <circle cx="39" cy="43" opacity=".7" r="4" />
      <circle className="fill-background" cx="66" cy="68" r="4" />
      <circle className="fill-background" cx="170" cy="119" r="5" />
    </svg>
  );
}

type GuideBannerProps = {
  guide: typeof analyticsGuide;
  className: string;
  children: ReactNode;
};

function GuideBanner({ guide, className, children }: GuideBannerProps) {
  const lastWord = guide.title.lastIndexOf(' ') + 1;

  return (
    <a
      className={cn(
        '@container/guide overflow-hidden rounded-sm transition-colors focus-visible:ring-2 focus-visible:ring-focus-ring',
        className,
      )}
      href={guide.url}
      rel="noreferrer"
      target="_blank"
    >
      <Inline
        className="h-full px-5 @max-[370px]/guide:flex-col @[480px]/guide:px-7"
        gap="md"
        justify="between"
      >
        <Stack className="max-w-80 py-6 @max-[370px]/guide:pb-0" gap="sm">
          <h2 className="text-xl leading-snug font-semibold tracking-tight text-pretty">
            {guide.title.slice(0, lastWord)}
            <span className="whitespace-nowrap">
              {guide.title.slice(lastWord)}
              <LucideIcon.ArrowUpRight
                aria-hidden="true"
                className="ml-1 inline-block align-text-bottom"
                size={16}
              />
            </span>
          </h2>
          <p className="text-base leading-normal text-pretty">{guide.description}</p>
        </Stack>
        {children}
      </Inline>
    </a>
  );
}

export function OverviewHelp() {
  return (
    <Grid className="@[800px]/overview:grid-cols-2 @[800px]/overview:gap-8" gap="lg">
      <GuideBanner
        className="bg-event-email-surface/65 text-event-email-icon hover:bg-event-email-surface"
        guide={analyticsGuide}
      >
        <AnalyticsIllustration />
      </GuideBanner>
      <GuideBanner
        className="bg-event-loss-surface/65 text-event-loss-icon hover:bg-event-loss-surface"
        guide={distributionGuide}
      >
        <DistributionIllustration />
      </GuideBanner>
    </Grid>
  );
}
