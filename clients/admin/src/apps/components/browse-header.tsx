import React, { useLayoutEffect, useRef, useState } from 'react';
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from '@tryghost/shade/components';
import { Container, Stack, Text } from '@tryghost/shade/primitives';
import { cn } from '@tryghost/shade/utils';
import { Link } from '@tryghost/admin-x-framework';

/** The space between tiles, and between the outer tiles and the backdrop's edges. */
const GAP = 16;
/** The smallest a tile gets; tiles grow from here so the columns fill the width exactly. */
const MIN_TILE = 40;

/** A stable number from 0 to 1 for a tile's place; each pair of seeds gives a different spread. */
function hash(row: number, column: number, rowSeed: number, columnSeed: number): number {
  const n = Math.sin(row * rowSeed + column * columnSeed) * 43758.5453;
  return n - Math.floor(n);
}

/**
 * The tints the tiles filled in solid among the outlines take: each colour, faint over the page.
 * Over a light page they come out as Shade's lightest tints; over a dark one they stay as faint,
 * where the solid tints would glare. Lime is pale to start with, so it needs more of its colour.
 */
const TINTS = [
  'bg-blue-500/12',
  'bg-pink-500/12',
  'bg-lime-500/20',
  'bg-purple-500/12',
  'bg-orange-500/12',
  'bg-green-500/12',
  'bg-yellow-500/12',
  'bg-red-500/12',
];

/** About one tile in five is filled with a tint, so the wall reads as made by hand, not ruled. */
const TINTED_SHARE = 0.22;

/**
 * The tint the tile at a row, and a column counted from the one under the copy's centre, is
 * filled with, if it's one of the few that are. A stable hash of its place, so the same tiles
 * keep the same tints between renders and as the screen widens.
 */
function tintAt(row: number, column: number): string | undefined {
  if (hash(row, column, 127.1, 311.7) >= TINTED_SHARE) {
    return undefined;
  }
  return TINTS[Math.floor(hash(row, column, 419.2, 371.9) * TINTS.length)];
}

/** Both bleed past the page's content box by as much as the layout says lies beyond it. */
const BLEED_START = 'var(--page-bleed-start, 0px)';
const BLEED_END = 'var(--page-bleed-end, 0px)';
/** The centre of the page's content, measured across the full-bleed backdrop. */
const CONTENT_CENTER = `calc(${BLEED_START} + (100% - ${BLEED_START} - ${BLEED_END}) / 2)`;
/**
 * Fades the pattern in from the top and out towards the bottom, so it settles into the page at
 * both edges without a divider.
 */
const FADE_EDGES = 'linear-gradient(to bottom, transparent, black 30%, black 45%, transparent)';
/** Clears the empty tiles from behind the copy, the same size on any screen. */
const CLEAR_MIDDLE = `radial-gradient(ellipse 440px 190px at ${CONTENT_CENTER} 50%, transparent 35%, black 100%)`;

interface PatternLayout {
  columns: number;
  rows: number;
  tile: number;
  /** The column under the centre of the page's content. */
  centerColumn: number;
}

/**
 * Fits whole tiles into the backdrop with the same space at its edges as between tiles, so no
 * tile is cut off at the top or the sides. Measured from layout, not the screen, so the slide as
 * the sidebar pins and unpins doesn't throw it.
 */
function usePatternLayout(): [React.RefObject<HTMLDivElement>, PatternLayout | null] {
  const ref = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<PatternLayout | null>(null);

  useLayoutEffect(() => {
    const backdrop = ref.current;
    const header = backdrop?.parentElement;
    if (!backdrop || !header) {
      return;
    }
    const measure = () => {
      const width = backdrop.clientWidth;
      const height = backdrop.clientHeight;
      const columns = Math.max(1, Math.floor((width - GAP) / (MIN_TILE + GAP)));
      const tile = (width - GAP * (columns + 1)) / columns;
      const rows = Math.max(1, Math.ceil((height - GAP) / (tile + GAP)));
      // The backdrop sits to the left of the header by the bleed, so the copy's centre is that
      // far in plus half the header
      const contentCenter = -backdrop.offsetLeft + header.clientWidth / 2;
      const centerColumn = Math.round((contentCenter - GAP - tile / 2) / (tile + GAP));
      setLayout({ columns, rows, tile, centerColumn });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(backdrop);
    observer.observe(header);
    return () => observer.disconnect();
  }, []);

  return [ref, layout];
}

/** A grid of whole tiles, spaced as evenly from the backdrop's edges as from each other. */
const PatternGrid: React.FC<{ layout: PatternLayout; children: React.ReactNode }> = ({
  layout,
  children,
}) => (
  <div
    className="absolute inset-0 grid content-start"
    style={{
      gap: GAP,
      padding: GAP,
      gridTemplateColumns: `repeat(${layout.columns}, minmax(0, 1fr))`,
      gridAutoRows: layout.tile,
    }}
  >
    {children}
  </div>
);

/**
 * A wall of empty tiles, a few filled with a light tint. A page backdrop, as the member map
 * is: it runs to the scrollport's edges, beneath the pinned sidebar's glass, and holds still while
 * the page slides as the sidebar pins and unpins. The tiles clear from behind the copy, and
 * everything fades out towards the bottom.
 */
const TilePattern: React.FC = () => {
  const [ref, layout] = usePatternLayout();
  return (
    <div
      ref={ref}
      aria-hidden="true"
      className="pointer-events-none absolute inset-y-0 -z-10 overflow-hidden"
      data-page-backdrop=""
      style={{ left: `calc(-1 * ${BLEED_START})`, right: `calc(-1 * ${BLEED_END})` }}
    >
      {layout && (
        <div
          className="absolute inset-0"
          style={{ maskImage: `${CLEAR_MIDDLE}, ${FADE_EDGES}`, maskComposite: 'intersect' }}
        >
          <PatternGrid layout={layout}>
            {Array.from({ length: layout.rows * layout.columns }, (_, index) => {
              const row = Math.floor(index / layout.columns);
              const column = (index % layout.columns) - layout.centerColumn;
              const tint = tintAt(row, column);
              return tint ? (
                <span key={index} className={cn('rounded-xl', tint)} />
              ) : (
                <span key={index} className="rounded-xl border border-border-default" />
              );
            })}
          </PatternGrid>
        </div>
      )}
    </div>
  );
};

/**
 * Browse's header: the pattern runs the full width of the scrollport, while the breadcrumb back
 * to Apps and the copy stay centred on the page's content.
 */
export const BrowseHeader: React.FC = () => (
  <header className="relative isolate py-16 sm:py-20">
    <TilePattern />
    <Container className="px-(--page-gutter)" size="page">
      <Stack align="center" className="mx-auto max-w-xl text-center" gap="md">
        {/* The breadcrumb sits close above the title, as its eyebrow */}
        <Stack align="center" gap="sm">
          <Breadcrumb>
            <BreadcrumbList className="justify-center">
              <BreadcrumbItem>
                <BreadcrumbLink asChild>
                  <Link to="/apps">Apps</Link>
                </BreadcrumbLink>
              </BreadcrumbItem>
              <BreadcrumbSeparator />
              <BreadcrumbItem>
                <BreadcrumbPage>Browse</BreadcrumbPage>
              </BreadcrumbItem>
            </BreadcrumbList>
          </Breadcrumb>
          {/* The sizes carry the line height, since tailwind-merge drops `leading` before a size */}
          <Text
            as="h1"
            className="page-title text-4xl/none font-title tracking-[-0.03em] text-balance sm:text-5xl/none"
            leading="none"
          >
            Tailor Ghost to your needs with apps
          </Text>
        </Stack>
        <Text className="text-balance" size="lg" tone="secondary">
          Add the tools your publication is missing, from Ghost and developers across the community.
        </Text>
      </Stack>
    </Container>
  </header>
);
