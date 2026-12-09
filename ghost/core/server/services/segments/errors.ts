import errors from '@tryghost/errors';
import type { SegmentRejection } from './tracking';

// The errors the segments service rejects a change to a segment with. Each is a ValidationError,
// which the API answers with a 422 that names the field at fault and gives the error's code, and
// records why the change was rejected on the command's span. A caller that goes on after a
// rejection, as the import does, tells them apart by their class.

/**
 * A change to a segment that the service rejected. It wrote nothing, so a caller's transaction
 * can go on after it.
 */
export abstract class SegmentError extends errors.ValidationError {
  /** Why the change was rejected, as the command's span records it. */
  abstract readonly reason: SegmentRejection;
  /**
   * Which rule rejected the change, as the API's error gives it, so that a client can tell the
   * rules apart without reading the message. A client relies on it, so it doesn't change.
   */
  abstract readonly code: `SEGMENT_${Uppercase<string>}`;
}

/**
 * Another segment has the name, as the service compares names or as the database's collation
 * does.
 */
export class NameTakenError extends SegmentError {
  readonly reason = 'name_taken';
  readonly code = 'SEGMENT_NAME_TAKEN';

  constructor() {
    super({ message: 'A segment with this name already exists', property: 'name' });
  }
}

/** A change gives a slug other than the segment's own, and a segment's slug can't change. */
export class SlugChangedError extends SegmentError {
  readonly reason = 'slug_changed';
  readonly code = 'SEGMENT_SLUG_CHANGED';

  constructor() {
    super({ message: "A segment's slug cannot be changed", property: 'slug' });
  }
}

export class OrderOutOfDateError extends SegmentError {
  readonly reason = 'order_out_of_date';
  readonly code = 'SEGMENT_ORDER_OUT_OF_DATE';

  constructor() {
    super({
      message: 'The order must name every segment exactly once. Reload and try again.',
      property: 'id',
    });
  }
}

export class SegmentInUseError extends SegmentError {
  readonly reason = 'in_use';
  readonly code = 'SEGMENT_IN_USE';

  constructor() {
    super({
      message: 'A segment that a post is waiting to be emailed to cannot be deleted.',
      context:
        "A post's email that has not been sent yet names this segment. Unschedule the post, or wait until its email is sent, then delete the segment.",
      property: 'id',
    });
  }
}

/** An active automation starts when members enter the segment, so it can't be deleted. */
export class SegmentInActiveAutomationError extends SegmentError {
  readonly reason = 'in_active_automation';
  readonly code = 'SEGMENT_IN_ACTIVE_AUTOMATION';

  constructor() {
    super({
      message: 'Cannot delete a segment used by an active automation.',
      context: 'Turn off every automation this segment triggers, then delete the segment.',
      property: 'id',
    });
  }
}

/** A new segment can't have the slug it was given, or no slug could be minted for it. */
export abstract class SlugRejectedError extends SegmentError {
  constructor(message: string) {
    super({ message, property: 'slug' });
  }
}

/** Another segment has the slug a new segment was given. */
export class SlugTakenError extends SlugRejectedError {
  readonly reason = 'slug_taken';
  readonly code = 'SEGMENT_SLUG_TAKEN';

  constructor() {
    super('A segment with this slug already exists');
  }
}

/**
 * A filter can't name a segment by the slug a new segment was given: the filter parser reads that
 * slug, without quotes, as something else.
 */
export class SlugUnusableError extends SlugRejectedError {
  readonly reason = 'slug_unusable';
  readonly code = 'SEGMENT_SLUG_UNUSABLE';

  constructor() {
    super(
      "A filter can't name a segment by this slug, as it reads the slug as something else, such as a number or a date",
    );
  }
}

/**
 * Every slug minted from a new segment's name is taken. That needs as many other segments whose
 * names mint the same slug as there are numbers a slug can be given.
 */
export class NoFreeSlugError extends SlugRejectedError {
  readonly reason = 'no_free_slug';
  readonly code = 'SEGMENT_NO_FREE_SLUG';

  constructor() {
    super('Could not mint a unique slug for this segment.');
  }
}

// The errors a read of a segment fails with, which a caller tells apart by their class. A change
// to a segment that doesn't exist fails with SegmentNotFoundError too.

/** No segment has the id a read or a change gives. */
export class SegmentNotFoundError extends errors.NotFoundError {
  readonly reason: SegmentRejection = 'not_found';

  constructor() {
    super({ message: 'Segment not found.' });
  }
}
