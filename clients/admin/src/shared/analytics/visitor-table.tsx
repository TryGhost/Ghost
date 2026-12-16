import type { ReactNode } from 'react';
import { Inline } from '@tryghost/shade/primitives';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  TableRowAction,
} from '@tryghost/shade/components';
import { formatNumber, formatPercentage } from '@tryghost/shade/utils';

export function TrafficSectionHeader({ title }: { title: ReactNode }) {
  return (
    <h2 className="section-heading border-b pb-3 [--text-section-heading:var(--text-section-heading-lg)]">
      {title}
    </h2>
  );
}

export function VisitorTable({
  label,
  valueLabel = 'Visitors',
  children,
}: {
  label: string;
  valueLabel?: string;
  children: ReactNode;
}) {
  return (
    <div className="@container/visitors">
      <Table aria-label={label} className="[--list-row-padding-inline:8px]">
        <TableHeader>
          <TableRow className="border-b-0" interactive={false}>
            <TableHead className="h-9" scope="col">
              {label}
            </TableHead>
            <TableHead className="text-right @max-[360px]/visitors:shade-row-end" scope="col">
              {valueLabel}
            </TableHead>
            <TableHead className="text-right @max-[360px]/visitors:hidden" scope="col">
              Share
            </TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  );
}

interface VisitorRowProps {
  name: ReactNode;
  truncateName?: boolean;
  icon?: ReactNode;
  visits: number;
  percentage: number;
  testId?: string;
  onClick?: () => void;
  href?: string;
}

export function VisitorRow({
  name,
  truncateName = true,
  icon,
  visits,
  percentage,
  testId,
  onClick,
  href,
}: VisitorRowProps) {
  const title = truncateName ? <span className="relative block truncate">{name}</span> : name;
  return (
    <TableRow className="h-10 border-b-0 [&>td]:py-0" data-testid={testId}>
      <TableCell className="static w-full max-w-0 text-md font-medium">
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-[3px] left-0 rounded-[2px] bg-chart-gray/50"
          style={{ width: `${Math.min(100, Math.max(0, percentage * 100))}%` }}
        />
        <Inline gap="sm">
          {icon && (
            <div aria-hidden="true" className="relative shrink-0">
              {icon}
            </div>
          )}
          {onClick ? (
            <TableRowAction className="min-w-0 text-left" onClick={onClick}>
              {title}
            </TableRowAction>
          ) : href ? (
            <TableRowAction asChild>
              <a className="min-w-0" href={href} rel="noreferrer" target="_blank">
                {title}
              </a>
            </TableRowAction>
          ) : (
            title
          )}
        </Inline>
      </TableCell>
      <TableCell className="text-right whitespace-nowrap tabular-nums @max-[360px]/visitors:shade-row-end">
        {formatNumber(visits)}
      </TableCell>
      <TableCell
        className="text-right whitespace-nowrap text-muted-foreground tabular-nums @max-[360px]/visitors:hidden"
        data-type="value-perc"
      >
        {formatPercentage(percentage)}
      </TableCell>
    </TableRow>
  );
}
