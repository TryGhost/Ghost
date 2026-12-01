import { z } from 'zod';
import * as authors from '../content/authors';
import { browseResponse, datetime, id, resourceResponse } from '../response';

export const INCLUDES = [
  'count.posts',
  'permissions',
  'roles',
  'roles.permissions',
  'two_factor',
] as const;

const permission = z.strictObject({
  action_type: z.string(),
  object_type: z.string(),
  object_id: z.null(),
});

const role = z.strictObject({
  id,
  name: z.string(),
  description: z.string().nullable(),
  created_at: datetime,
  updated_at: datetime,
});

/** A staff user as the Admin API returns them: the Content API's author plus private details. */
export const record = authors.record.extend({
  email: z.string(),
  status: z.string(),
  accessibility: z.string().nullable(),
  tour: z.string().nullable(),
  last_seen: datetime.nullable(),
  created_at: datetime,
  updated_at: datetime,
  comment_notifications: z.boolean(),
  free_member_signup_notification: z.boolean(),
  paid_subscription_started_notification: z.boolean(),
  paid_subscription_canceled_notification: z.boolean(),
  mention_notifications: z.boolean(),
  recommendation_notifications: z.boolean(),
  milestone_notifications: z.boolean(),
  donation_notifications: z.boolean(),
  gift_subscription_notifications: z.boolean(),
});

/** The user record returned for the given `include`. `roles.permissions` also loads `roles`. */
export const recordFor = (include: readonly string[]) => {
  const rolePermissions = include.includes('roles.permissions');

  return record.extend({
    ...(include.includes('count.posts') && { count: authors.recordWithPostCount.shape.count }),
    ...((rolePermissions || include.includes('roles')) && {
      roles: z.array(rolePermissions ? role.extend({ permissions: z.array(permission) }) : role),
    }),
    ...(include.includes('permissions') && { permissions: z.array(permission) }),
    // Only for the Owner and Administrators while authenticator apps are on
    ...(include.includes('two_factor') && { two_factor_enabled: z.boolean().optional() }),
  });
};

const responsesOf = <Item extends z.ZodType>(item: Item) => ({
  browse: browseResponse('users', item),
  read: resourceResponse('users', item),
  edit: resourceResponse('users', item),
});

export const responses = responsesOf(record);

/** The response schemas for a request's parsed options. */
export const responsesFor = (request: { include?: readonly string[] }) =>
  responsesOf(recordFor(request.include ?? []));

export type UserRecord = z.output<typeof record>;
export type UsersBrowseResponse = z.output<typeof responses.browse>;
/** The body of a `read` or `edit` response. */
export type UserResponse = z.output<typeof responses.read>;
