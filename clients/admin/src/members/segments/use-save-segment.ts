import { type Segment, useAddSegment } from '@tryghost/admin-x-framework/api/segments';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import { useState } from 'react';
import { segmentWriteFailure } from './segment-write-failure';

const NAME_MISSING = 'Enter a name for the segment';
const FILTERS_MISSING = 'Add a filter to choose who is in the segment';

/** The state of a segment being made: its name and the save. */
export function useSaveSegment(onCreated?: (segment: Segment) => void) {
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [missedFilters, setMissedFilters] = useState(false);
  const { mutateAsync: addSegment, isPending } = useAddSegment();
  const handleError = useHandleError();

  /** Saves the segment. Resolves to whether it was saved. */
  const save = async (filter: string | undefined): Promise<boolean> => {
    if (isPending) {
      return false;
    }
    const missingName = !name.trim();
    setMissedFilters(!filter);
    if (missingName) {
      setError(NAME_MISSING);
    }
    if (missingName || !filter) {
      return false;
    }
    try {
      const { segments } = await addSegment({ name: name.trim(), filter });
      const [segment] = segments;
      if (segment) {
        onCreated?.(segment);
      }
      return true;
    } catch (err) {
      const failure = segmentWriteFailure(err, 'add');
      if (failure.report) {
        handleError(err, { withToast: false, displayedMessage: failure.message });
      }
      setError(failure.message);
      return false;
    }
  };

  return {
    name,
    setName: (next: string) => {
      setName(next);
      setError('');
    },
    error,
    /** What to say when the last save found no filters, until there are some. */
    filterError: (filter: string | undefined) => (missedFilters && !filter ? FILTERS_MISSING : ''),
    isPending,
    save,
  };
}
