import type { ReactNode } from 'react';
import { Button } from '@tryghost/shade/components';
import { Inline } from '@tryghost/shade/primitives';
import { Link } from '@tryghost/admin-x-framework';
import { LucideIcon, cn } from '@tryghost/shade/utils';

type OverviewSectionProps = {
  title: string;
  testId?: string;
  className?: string;
  breakdown?: ReactNode;
  children: ReactNode;
  to?: string;
  onShare?: () => void;
};

export function OverviewSection({
  title,
  testId,
  className,
  breakdown,
  children,
  to,
  onShare,
}: OverviewSectionProps) {
  return (
    <div className="group/overview contents">
      <section className={cn('min-w-0', className)} data-testid={testId}>
        <Inline className="mb-5 min-h-8 border-b pb-3" gap="sm" justify="between">
          <h2 className="section-heading [--text-section-heading:var(--text-section-heading-lg)]">
            {to ? (
              <Link
                className="group/title flex items-center gap-2 rounded-sm text-foreground focus-visible:ring-1 focus-visible:ring-focus-ring"
                to={to}
              >
                {title}
                <LucideIcon.ArrowRight
                  aria-hidden="true"
                  className="shrink-0 -translate-x-1.5 opacity-0 transition-[opacity,translate] duration-200 ease-out group-hover/overview:translate-x-0 group-hover/overview:opacity-100 group-focus-visible/title:translate-x-0 group-focus-visible/title:opacity-100 motion-reduce:translate-x-0 motion-reduce:transition-none pointer-coarse:translate-x-0 pointer-coarse:opacity-100"
                  size={18}
                />
              </Link>
            ) : (
              title
            )}
          </h2>
          {onShare && (
            <Button aria-label="Share gift link" size="sm" variant="ghost" onClick={onShare}>
              <LucideIcon.Share /> Share
            </Button>
          )}
        </Inline>
        {children}
      </section>
      {breakdown}
    </div>
  );
}
