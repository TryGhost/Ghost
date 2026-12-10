import React from 'react';
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
  Badge,
} from '@tryghost/shade/components';
import { Inline, Text } from '@tryghost/shade/primitives';
import { LucideIcon, formatNumber } from '@tryghost/shade/utils';
import {
  type AppPermissionKey,
  type ScopeChange,
  type ScopeLine,
  describeScopes,
} from '@tryghost/app-contracts';
import type { AppManifest } from '@tryghost/admin-x-framework/api/app-installations';
import { markScopeChanges } from '@/apps/lib/scope-changes';
import { servedFrom } from '@/apps/lib/served-from';

const NO_ACCESS = 'This app doesn’t ask for access to anything on your site.';

/** An icon for each kind of resource a scope covers, so the list can be scanned. */
const RESOURCE_ICONS: Record<string, LucideIcon.LucideIcon> = {
  post: LucideIcon.FileText,
  tag: LucideIcon.Tag,
  product: LucideIcon.CreditCard,
  newsletter: LucideIcon.Mail,
  slug: LucideIcon.Link,
  user: LucideIcon.Users,
};

/**
 * How many permissions a resource has after its name, styled as Staff's counts of the people in
 * each role: a circle for a single digit, widening into a pill for more. Screen readers hear
 * "2 permissions".
 */
const PermissionCount: React.FC<{ line: ScopeLine }> = ({ line }) => (
  <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-secondary px-1.5 text-xs leading-[21px] font-semibold text-text-secondary">
    {formatNumber(line.actions.length)}
    <span className="sr-only">{line.actions.length === 1 ? ' permission' : ' permissions'}</span>
  </span>
);

/** A resource's icon, name and permission count in one row, marked when an update adds to it. */
const RowHeading: React.FC<{ line: ScopeLine; added: ReadonlySet<AppPermissionKey> }> = ({
  line,
  added,
}) => {
  const Icon = RESOURCE_ICONS[line.resource] ?? LucideIcon.Database;
  return (
    <span className="flex min-w-0 items-center gap-3">
      <Icon className="size-5 shrink-0 text-muted-foreground" />
      <Inline align="center" className="min-w-0" gap="sm">
        <Text size="sm" weight="semibold">
          {line.title}
        </Text>
        <PermissionCount line={line} />
        {line.scopes.some((scope) => added.has(scope)) && <Badge variant="success">New</Badge>}
      </Inline>
    </span>
  );
};

/**
 * What an app can access, for its review: one bordered list, a row per resource with its icon,
 * name and how many permissions it has in a circle beside it, opening to the permissions
 * themselves, one at a time. An update's new permissions are marked, and what it no longer
 * requires follows, quieter. Where the app's data is sent closes the list as a muted row that
 * doesn't open.
 */
export const PermissionList: React.FC<{
  manifest: AppManifest;
  /** What an update changes in access. */
  changes?: readonly ScopeChange[];
}> = ({ manifest, changes = [] }) => {
  const lines = describeScopes(manifest.scopes);
  const { added, removed } = markScopeChanges(changes);
  return (
    <div className="rounded-xl border border-border-default" data-testid="access-indicator">
      {lines.length === 0 && (
        <div className="border-b px-5 py-4" data-testid="app-no-access">
          <Text size="sm" tone="secondary">
            {NO_ACCESS}
          </Text>
        </div>
      )}
      {lines.length > 0 && (
        // The first resource starts open, so the review shows what a permission means.
        <Accordion defaultValue={lines[0].resource} type="single" collapsible>
          {lines.map((line) => (
            <AccordionItem
              key={line.resource}
              className="px-5"
              data-testid="access-item"
              value={line.resource}
            >
              <AccordionTrigger className="gap-4 py-4 hover:no-underline">
                <RowHeading added={added} line={line} />
              </AccordionTrigger>
              <AccordionContent className="pl-8">
                <ul className="m-0 flex list-disc flex-col gap-1 pl-5">
                  {line.actions.map((action, index) => {
                    const isNew = added.has(line.scopes[index]);
                    return (
                      <li key={action} data-testid={isNew ? 'access-new' : undefined}>
                        <Text as="span" size="sm" tone="secondary">
                          {action}
                        </Text>
                        {/* On the text's baseline, so "New" lines up with the words before it. */}
                        {isNew && (
                          <Badge className="ml-1 align-baseline" variant="success">
                            New
                          </Badge>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      )}
      {removed.length > 0 && (
        <div data-testid="app-access-removed">
          {removed.map((line) => (
            <div
              key={line.resource}
              className="flex items-center gap-3 border-b px-5 py-4 opacity-60"
              data-testid="access-removed-item"
            >
              <LucideIcon.MinusCircle className="size-5 shrink-0 text-muted-foreground" />
              <Text size="sm" tone="secondary">
                No longer requires {line.title.toLowerCase()}: {line.actions.join(' ')}
              </Text>
            </div>
          ))}
        </div>
      )}
      <div
        className="flex items-center gap-2 rounded-b-xl bg-muted/50 px-5 py-3"
        data-testid="app-data-accessed-by"
      >
        <LucideIcon.Globe className="size-4 shrink-0 text-muted-foreground" />
        <Text size="sm" tone="secondary">
          Data is sent to{' '}
          <span className="font-medium break-words text-foreground">{servedFrom(manifest)}</span>
        </Text>
      </div>
    </div>
  );
};
