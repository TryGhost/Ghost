import React from 'react';
import {
  Button,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@tryghost/shade/components';
import { Text } from '@tryghost/shade/primitives';
import type { InstallFailure } from '@/apps/lib/install-failure';
import { type Attempted, describeFailure, failureTitle, isRetryable } from './failure-words';

interface FailedProps {
  failure: InstallFailure;
  attempted: Attempted;
  onClose: () => void;
  /** Only for failures trying again can fix. */
  onRetry?: () => void;
}

/** What Ghost found wrong with the app, or what it couldn't reach, under the explanation. */
export const FailureDetails: React.FC<{ failure: InstallFailure }> = ({ failure }) => (
  <>
    {failure.kind === 'problems' && (
      <ul className="border-t" data-testid="app-install-problems">
        {failure.problems.map((problem) => (
          <li key={`${problem.title}:${problem.detail}`} className="border-b py-3">
            <Text as="div" weight="semibold">
              {problem.title}
            </Text>
            <Text as="div" className="break-all" size="sm" tone="secondary">
              {problem.detail}
            </Text>
          </li>
        ))}
      </ul>
    )}
    {failure.kind === 'unreachable' && failure.detail && (
      <Text
        as="p"
        className="break-all"
        data-testid="app-install-unreachable"
        size="sm"
        tone="secondary"
      >
        {failure.detail}
      </Text>
    )}
  </>
);

/** Why it stopped, with Try again when that could help. */
export const Failed: React.FC<FailedProps> = ({ failure, attempted, onClose, onRetry }) => {
  const retryable = onRetry && isRetryable(failure);
  return (
    <>
      {/* The details belong to the copy above them, closer than the dialog's own gap. */}
      <div className="grid gap-3">
        <DialogHeader className="gap-3">
          <DialogTitle>{failureTitle(failure, attempted)}</DialogTitle>
          {/* Ghost's explanation of an unconfirmed app can hold long, unbroken addresses. */}
          <DialogDescription
            className={failure.kind === 'unconfirmed' ? 'wrap-anywhere' : undefined}
            data-testid={failure.kind === 'unconfirmed' ? 'app-install-unconfirmed' : undefined}
          >
            {describeFailure(failure)}
          </DialogDescription>
        </DialogHeader>
        <FailureDetails failure={failure} />
      </div>
      <DialogFooter>
        {retryable ? (
          <>
            <Button variant="outline" onClick={onClose}>
              Cancel
            </Button>
            <Button onClick={onRetry}>Try again</Button>
          </>
        ) : (
          <Button onClick={onClose}>OK</Button>
        )}
      </DialogFooter>
    </>
  );
};
