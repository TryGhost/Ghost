import type { z } from 'zod';
import type { Principal } from '../../../../../../auth/principal';
import {
  capabilities,
  type Capabilities,
  type Capability,
} from '../../../../../../auth/policy/capabilities';
import { missingScope } from '../../../../../../auth/policy/scopes';
import { reportOnly } from '../utils/strip-to-schema';

// A related resource can always be identified by these fields.
export const IDENTIFYING_FIELDS = { id: true, name: true, slug: true } as const;

/**
 * Who a response is for: which API's records apply, and the caller's scopes. Every response
 * outside the Content API uses the Admin API's records.
 */
export interface Reader {
  api: 'content' | 'admin';
  scopes: Capabilities['scopes'];
}

export function readerOf(api: Reader['api'], principal: Principal): Reader {
  return { api, scopes: capabilities(principal).scopes };
}

export function holds(reader: Reader, scope: Capability): boolean {
  return missingScope(reader.scopes, [scope]) === undefined;
}

/**
 * Whether the reader can read a resource through its own routes, with its `read` or `browse`. A
 * reader that can't still receives the resource as the answer to a write.
 */
export function reads(reader: Reader, resource: string): boolean {
  return holds(reader, `${resource}:read`) || holds(reader, `${resource}:browse`);
}

/** Whether the reader has a list of scopes, as an app does, rather than unlimited scopes. */
export function isScoped(reader: Reader): boolean {
  return reader.scopes !== 'unlimited';
}

/** Returns `record` unchanged for a scoped reader, and report-only for an unlimited reader. */
export function enforcedForScoped<Record extends z.ZodType>(
  reader: Reader,
  record: Record,
): Record {
  return isScoped(reader) ? record : reportOnly(record);
}
