import type { Frame } from '@tryghost/api-framework';
import pick from 'lodash/pick';
import { LEGACY_OPTIONS } from '../../../auth/policy/post-writes';

/** The fields of a post or page write the permission check reads, for its role and scope rules. */
export const POST_WRITE_ATTRS = [
  'status',
  'authors',
  'visibility',
  'tiers',
  'tags',
  'type',
  'published_at',
  'email_only',
  'codeinjection_head',
  'codeinjection_foot',
  'mobiledoc',
] as const;

// The query options that change what a write does, which the check reads beside its fields
const POST_WRITE_OPTIONS = ['newsletter', 'email_segment', ...LEGACY_OPTIONS] as const;

/**
 * For a route's `permissions.unsafeAttrsObject`: the fields and query options of a post or
 * page write that the permission check reads.
 */
export const postWriteAttrs = (docName: 'posts' | 'pages') => (frame: Frame) => ({
  ...pick((frame.data as Record<string, object[] | undefined>)[docName]?.[0], POST_WRITE_ATTRS),
  ...pick(frame.options, POST_WRITE_OPTIONS),
});
