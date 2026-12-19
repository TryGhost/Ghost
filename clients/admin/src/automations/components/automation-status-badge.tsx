import React from 'react';
import { cn } from '@tryghost/shade/utils';
import type { AutomationStatus } from '@tryghost/admin-x-framework/api/automations';

const labels: Record<AutomationStatus, string> = {
  active: 'Live',
  inactive: 'Off',
  archived: 'Archived',
};

const AutomationStatusBadge: React.FC<{ status: AutomationStatus; plain?: boolean }> = ({
  status,
  plain,
}) => {
  const live = status === 'active';
  return (
    <span
      className={cn(
        'inline-flex items-center whitespace-nowrap',
        plain
          ? [
              'gap-2 text-2xs font-medium tracking-[0.04em] uppercase',
              live ? 'text-publish-accent' : 'text-muted-foreground',
              status === 'inactive' && 'text-muted-foreground/85',
            ]
          : [
              'gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium uppercase',
              live ? 'bg-green/20 text-green' : 'bg-muted text-muted-foreground',
            ],
      )}
    >
      {(plain || live) && (
        <span
          aria-hidden="true"
          className={plain ? 'size-2 bg-current' : 'size-1.5 rounded-full bg-green'}
        />
      )}
      {labels[status]}
    </span>
  );
};

export default AutomationStatusBadge;
