import { Added, Deleted, Edited, type OnUpdated } from '../../lib/changes';
import type { SegmentData } from './models';

/** A segment was added after the others. */
export class SegmentAdded extends Added('SegmentAdded')<SegmentData> {}

/** A segment's name, its filter, or both changed. Its id and its slug stay the same. */
export class SegmentEdited extends Edited('SegmentEdited')<SegmentData> {}

/** A segment was deleted. */
export class SegmentDeleted extends Deleted('SegmentDeleted')<SegmentData> {}

/**
 * A change a segments command made, in the service's own terms. Each command makes one change,
 * which carries the whole segment as it was and as it is now.
 */
export type SegmentChange = SegmentAdded | SegmentEdited | SegmentDeleted;

/** The function the segments service calls with each change it makes. */
export type OnSegmentUpdated = OnUpdated<SegmentChange>;
