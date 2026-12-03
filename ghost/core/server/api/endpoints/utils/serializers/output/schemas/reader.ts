import type { z } from 'zod';
import type { Principal } from '../../../../../../auth/principal';
import { capabilities, type Capabilities } from '../../../../../../auth/policy/capabilities';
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

/** The record enforced for an app, and report-only for every other reader. */
export function enforcedForApps<Record extends z.ZodType>(reader: Reader, record: Record): Record {
  return reader.kind === 'app' ? record : reportOnly(record);
}
