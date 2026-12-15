import { type Segment, useAddSegment } from '@tryghost/admin-x-framework/api/segments';
import { useHandleError } from '@tryghost/admin-x-framework/hooks';
import { useEffect, useRef } from 'react';
import { segmentWriteFailure } from './segment-write-failure';

export function useCreateSegment(onCreated: (segment: Segment) => void) {
  const { mutateAsync: addSegment, isPending } = useAddSegment();
  const handleError = useHandleError();
  const isMounted = useRef(true);
  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
    };
  }, []);

  const create = async (name: string, filter: string): Promise<string | null> => {
    try {
      const { segments } = await addSegment({ name, filter });
      const [segment] = segments;
      if (segment && isMounted.current) {
        onCreated(segment);
      }
      return null;
    } catch (err) {
      const failure = segmentWriteFailure(err, 'add');
      if (failure.report) {
        handleError(err, { withToast: false, displayedMessage: failure.message });
      }
      return failure.message;
    }
  };

  return { create, isPending };
}
