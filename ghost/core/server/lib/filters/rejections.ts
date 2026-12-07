export type FilterRejection =
  | 'FILTER_NOT_TEXT'
  | 'FILTER_SYNTAX'
  | 'FILTER_KEY_REFUSED'
  | 'FILTER_UNSUPPORTED'
  | 'FILTER_SEGMENT_INVALID'
  | 'FILTER_SEGMENT_NOT_FOUND'
  | 'FILTER_SEGMENTS_DISABLED'
  | 'FILTER_METAFIELD_INVALID'
  | 'FILTER_VISIBILITY_INVALID'
  | 'FILTER_LINK_INVALID';

export interface Rejection {
  readonly code: FilterRejection;
  readonly message?: string;
  readonly context?: string;
  readonly help?: string;
  readonly property?: string;
  readonly err?: Error;
}

export function filterError<Refusal>(
  Kind: new (rejection: Rejection) => Refusal,
  rejection: Rejection,
): Refusal {
  return new Kind(rejection);
}
