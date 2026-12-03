import type { z } from 'zod';
import type { Principal } from '../../../../../../auth/principal';
import {
  capabilities,
  type Capabilities,
  type Capability,
} from '../../../../../../auth/policy/capabilities';
import { missingScope } from '../../../../../../auth/policy/scopes';
import { reportOnly } from '../utils/strip-to-schema';

/** Who a response is for: the API whose shape it takes, the kind of caller, and its scopes. */
export interface Reader {
  api: 'content' | 'admin';
  kind: Principal['kind'];
  scopes: Capabilities['scopes'];
}

export function readerOf(api: Reader['api'], principal: Principal): Reader {
  return { api, kind: principal.kind, scopes: capabilities(principal).scopes };
}

export function holds(reader: Reader, scope: Capability): boolean {
  return missingScope(reader.scopes, [scope]) === undefined;
}

/** Whether the reader holds a list of scopes, as an app does, rather than unlimited scopes. */
export function isScoped(reader: Reader): boolean {
  return reader.scopes !== 'unlimited';
}

/** The record enforced for a scoped reader, and report-only for a reader with unlimited scopes. */
export function enforcedForScoped<Record extends z.ZodType>(
  reader: Reader,
  record: Record,
): Record {
  return isScoped(reader) ? record : reportOnly(record);
}
