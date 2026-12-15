import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { toast } from 'sonner';
import type { ReloadOutcome } from '@/editor/session/use-editor-session';
import { LeaseOutdatedNotice } from './lease-notice';

describe('LeaseOutdatedNotice', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it.each<ReloadOutcome>(['failed', 'gone', 'superseded'])(
    'says so when a confirmed reload was %s',
    async (outcome) => {
      const error = vi.spyOn(toast, 'error').mockReturnValue('');
      const onReload = vi.fn((): Promise<ReloadOutcome> => Promise.resolve(outcome));
      render(
        <LeaseOutdatedNotice
          contentText={() => ''}
          lease={{ locked: true, reason: 'outdated' }}
          resourceType="post"
          onReload={onReload}
        />,
      );

      fireEvent.click(screen.getByRole('button', { name: 'Reload' }));
      fireEvent.click(await screen.findByRole('button', { name: 'Discard and reload' }));

      expect(onReload).toHaveBeenCalledExactlyOnceWith({ discardUnsaved: true });
      await waitFor(() => expect(error).toHaveBeenCalledWith('Couldn’t reload this post'));
    },
  );
});
