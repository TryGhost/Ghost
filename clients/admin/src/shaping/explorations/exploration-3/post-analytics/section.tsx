import React from 'react';
import { Card, CardContent } from '@tryghost/shade/components';
import { LucideIcon, cn } from '@tryghost/shade/utils';

// EXPLORATION ONLY — never merge (see src/shaping/README.md).
//
// Member detail's section shape (members/detail/member-detail.tsx): a
// section-heading title, an optional action beside it, then the content
// under a single hairline (Card's `ruled` variant), no box, no padding.
//
// A section with somewhere to go (`href`, its tab) works like the Analytics
// Overview's stat cards (exploration-1/overview-kpis.tsx): the title is the
// link, and hovering the section raises a right arrow after it, through a
// mask. Sections mark themselves `group/section` for it.

// The arrow, hidden below its mask until the section is hovered or has focus
const HoverArrow: React.FC = () => (
  <span aria-hidden="true" className="flex size-4 shrink-0 overflow-hidden">
    <LucideIcon.ArrowRight className="size-4 translate-y-full stroke-[1.5px] text-foreground transition-transform duration-200 ease-out group-focus-within/section:translate-y-0 group-hover/section:translate-y-0 motion-reduce:transition-none" />
  </span>
);

export const SectionTitle: React.FC<{
  id: string;
  title: string;
  href?: string;
  className?: string;
}> = ({ id, title, href, className }) => (
  <h3 className={cn('section-heading text-base font-semibold', className)} id={id}>
    {href ? (
      <a className="inline-flex items-center gap-1.5 rounded-sm" href={href}>
        {title}
        <HoverArrow />
      </a>
    ) : (
      title
    )}
  </h3>
);

export const Section: React.FC<{
  id: string;
  title: string;
  href?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}> = ({ id, title, href, action, children, testId }) => (
  <section aria-labelledby={id} className="group/section flex flex-col gap-3" data-testid={testId}>
    <div className="flex flex-wrap items-center justify-between gap-x-4">
      <SectionTitle href={href} id={id} title={title} />
      {action}
    </div>
    <Card variant="ruled">
      <CardContent>{children}</CardContent>
    </Card>
  </section>
);

// A post tab's headline number (Growth, Newsletter), as the Analytics
// Overview's stat cards: the 13px stat-label over a 32px number. With
// somewhere to go, the label is the link and a right arrow rises after it on
// hover (exploration-1/overview-kpis.tsx). `color` leads the label with its
// chart colour's square.
export const LinkedStat: React.FC<{
  label: string;
  value: React.ReactNode;
  color?: string;
  onClick?: () => void;
}> = ({ label, value, color, onClick }) => {
  const labelContent = (
    <>
      {color && (
        <span aria-hidden="true" className="size-2 shrink-0" style={{ backgroundColor: color }} />
      )}
      <span className="stat-label transition-colors group-hover/stat:text-foreground">{label}</span>
    </>
  );

  return (
    <div className="group/stat flex flex-col gap-2">
      {onClick ? (
        <button
          className="flex cursor-pointer items-center gap-1.5 self-start text-left"
          type="button"
          onClick={onClick}
        >
          {labelContent}
          <span aria-hidden="true" className="flex size-4 shrink-0 overflow-hidden">
            <LucideIcon.ArrowRight className="size-4 translate-y-full stroke-[1.5px] text-foreground transition-transform duration-200 ease-out group-focus-within/stat:translate-y-0 group-hover/stat:translate-y-0 motion-reduce:transition-none" />
          </span>
        </button>
      ) : (
        <span className="flex items-center gap-1.5">{labelContent}</span>
      )}
      <span className="text-4xl leading-none font-normal tracking-tight">{value}</span>
    </div>
  );
};

// Numbers stacked as quiet rows, label on the left and the number on the
// right: member detail's newsletter list, without its hairlines
// (member-newsletters-field.tsx), with the number in mono
export const StatList: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <ul>{children}</ul>
);

export const StatRow: React.FC<{
  label: string;
  children: React.ReactNode;
  testId?: string;
}> = ({ label, children, testId }) => (
  <li
    className="flex items-center justify-between gap-4 py-2.5 first:pt-0 last:pb-0"
    data-testid={testId}
  >
    <span className="text-muted-foreground">{label}</span>
    <span className="font-mono font-medium tabular-nums in-data-[admin7-design=true]:text-md">
      {children}
    </span>
  </li>
);

// A number with its label above: member detail's stat-label and stat-value
export const Stat: React.FC<{
  label: string;
  children: React.ReactNode;
  className?: string;
  testId?: string;
}> = ({ label, children, className, testId }) => (
  <div className={cn('flex flex-col gap-2', className)} data-testid={testId}>
    <p className="stat-label text-muted-foreground">{label}</p>
    <p className="stat-value text-2xl font-semibold">{children}</p>
  </div>
);
