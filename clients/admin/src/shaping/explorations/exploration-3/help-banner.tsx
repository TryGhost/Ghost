import BannerGraphic from '@/shaping/explorations/exploration-1/assets/dashboard-graphics.png';
import React from 'react';
import { LucideIcon } from '@tryghost/shade/utils';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Exploration 3's help links at the bottom of Overview: Exploration 1's
// (exploration-1/help-banners.tsx) simplified after Shapeshifter's promo
// blocks (shapeshifter.ghost.org): one block of text, no title or button,
// and a round white arrow at the far right, over the letterform graphic.
// The text and arrow in a darker shade of the background (yellow 800 on
// yellow 200), as Shapeshifter's.
// The whole banner is the link, as before; the analytics help doc stays a
// plain text link under it.

const HelpBanner: React.FC = () => (
  <div className="flex flex-col items-start gap-4">
    <a
      className="group/banner relative flex min-h-[160px] w-full items-center overflow-hidden rounded-sm bg-yellow-200"
      href="https://ghost.org/resources/content-distribution/"
      rel="noreferrer"
      target="_blank"
    >
      <p className="relative z-10 max-w-[60%] p-10 text-2xl leading-snug text-yellow-800">
        Creating content is only half the puzzle. Learn how distribution gets your work seen online.
      </p>
      <img
        alt=""
        aria-hidden="true"
        className="absolute top-0 right-0 h-full max-w-[40%] rounded-none! object-cover object-left"
        src={BannerGraphic}
      />
      {/* Presentational: the whole banner is the link. A round arrow that,
          as Shapeshifter's, grows into a pill with its label when the banner
          is hovered or focused; pinned by its right edge, so it grows left */}
      <span
        aria-hidden="true"
        className="absolute top-1/2 right-10 z-10 flex h-10 -translate-y-1/2 items-center rounded-full bg-background px-3 text-yellow-800 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:stroke-[1.5px]"
      >
        <span className="max-w-0 overflow-hidden text-md font-medium whitespace-nowrap opacity-0 transition-all duration-200 ease-out group-hover/banner:max-w-20 group-hover/banner:pr-2 group-hover/banner:pl-1 group-hover/banner:opacity-100 group-focus-visible/banner:max-w-20 group-focus-visible/banner:pr-2 group-focus-visible/banner:pl-1 group-focus-visible/banner:opacity-100 motion-reduce:transition-none">
          Read
        </span>
        <LucideIcon.ArrowRight />
      </span>
    </a>

    <a
      className="flex items-center gap-1.5 text-md text-muted-foreground transition-colors hover:text-foreground [&_svg]:size-4 [&_svg]:stroke-[1.5px]"
      href="https://ghost.org/help/native-analytics"
      rel="noreferrer"
      target="_blank"
    >
      About analytics in Ghost
      <LucideIcon.ArrowRight />
    </a>
  </div>
);

export default HelpBanner;
