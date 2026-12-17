import type { Knex } from 'knex';
import { z } from 'zod';
import { accept, shaped } from '@tryghost/metafield-types';
import {
  valueRowsToWrite,
  storedValueAs,
} from '../../../core/server/services/members-metafields/metafields/storage';
import { fields, values, parent, type Resource } from './schema';
import {
  check,
  etag,
  identifier,
  match,
  mergeOutput,
  parseStoredOutput,
  patchSchema,
  publicKey,
  publication,
  visible,
  type Grant,
  type Output,
} from './policy';

const definition = z.strictObject({
  key: identifier,
  type: z.enum(['boolean', 'short_text', 'long_text']),
  access: z.strictObject({ client: z.enum(['none', 'read']) }).default({ client: 'none' }),
  retention: z.enum(['persistent', 'installation']).default('persistent'),
  archived: z.boolean().default(false),
});
type Kind = z.infer<typeof definition>['type'] | 'output';
type Field = {
  holder: string;
  field_key: string;
  type: Kind;
  client: string;
  retention: string;
  archived: number;
};
type Row = Field & { value_text: string; resource_id: string };
export type Target = { resource: Resource; id: string };
type Data = Output & { metafields: Record<string, unknown> };

export async function definitions(trx: Knex, g: Grant, r: Resource, body?: unknown) {
  const list = () =>
    trx<Field>(fields(r))
      .where({ holder: g.installation })
      .whereNot('field_key', publicKey)
      .orderBy('field_key');
  if (body !== undefined) {
    const changes = z
      .strictObject({ definitions: z.array(definition).min(1).max(100) })
      .parse(body);
    const current = await list();
    const keys = new Set<string>();
    const rows = changes.definitions.map((d) => {
      check(!keys.has(d.key), 422, 'DUPLICATE_KEY');
      keys.add(d.key);
      const old = current.find((f) => f.field_key === d.key);
      check(!old || old.type === d.type, 409, 'INCOMPATIBLE_DEFINITION');
      return {
        namespace: g.app,
        holder: g.installation,
        field_key: d.key,
        type: d.type,
        client: d.access.client,
        retention: d.retention,
        archived: d.archived,
      };
    });
    check(
      new Set([...keys, ...current.map((d) => d.field_key)]).size <= (r === 'site' ? 100 : 25),
      409,
      'FIELD_LIMIT',
    );
    // Under the exclusive installation lock. Never let a definition migrate between holders here.
    await trx(fields(r))
      .insert(rows)
      .onConflict(['namespace', 'field_key'])
      .merge(['client', 'retention', 'archived']);
  }
  return {
    definitions: (await list()).map((d) => ({
      key: d.field_key,
      type: d.type,
      access: { client: d.client },
      retention: d.retention,
      archived: Boolean(d.archived),
    })),
  };
}

function encode(type: Kind, value: unknown) {
  if (type === 'boolean') {
    return String(z.boolean().parse(value));
  }
  check(type !== 'output', 422, 'RESERVED');
  const result = accept(shaped({ type }), value);
  check(result.success, 422, 'INVALID_VALUE');
  const row = valueRowsToWrite(result.accepted).set[0];
  check(row, 422, 'EMPTY_VALUE');
  return row.value_text;
}

function project(
  rows: Pick<Row, 'field_key' | 'type' | 'value_text'>[],
  grant: Grant,
  frame: boolean,
): Data {
  const privateValues = new Map<string, unknown>();
  let sections: Output = {};
  for (const { field_key, type, value_text } of rows) {
    if (type === 'output') {
      if (!frame) {
        const stored = parseStoredOutput(value_text);
        if (!stored) {
          require('@tryghost/logging').warn('Unreadable stored app output');
          continue;
        }
        sections = visible(stored, grant);
      }
    } else {
      if (type === 'boolean' && value_text !== 'true' && value_text !== 'false') {
        require('@tryghost/logging').warn('Unreadable stored app boolean');
        continue;
      }
      const value =
        type === 'boolean'
          ? value_text === 'true'
          : storedValueAs({ type }, [{ value_text, path: '' }], () => {
              throw new Error('Malformed field');
            });
      privateValues.set(field_key, value);
    }
  }
  return { metafields: Object.fromEntries(privateValues), ...sections };
}

// The same projection and one indexed query for one resource or a page of them.
// A site is a singleton with no synthetic entity in the database.
export async function batch(trx: Knex, g: Grant, r: Resource, ids: string[], frame: boolean) {
  const column = parent[r];
  const query = trx(values(r) + ' as v')
    .join(fields(r) + ' as f', function () {
      this.on('f.namespace', 'v.namespace').andOn('f.field_key', 'v.field_key');
    })
    .where({ 'f.holder': g.installation, 'v.namespace': g.app });
  if (column) {
    query.whereIn('v.' + column, ids);
  }
  if (frame) {
    query.where('f.client', 'read');
  }
  const rows: Row[] = await query
    .select(
      'f.field_key',
      'f.type',
      'f.archived',
      'v.value_text',
      column ? 'v.' + column + ' as resource_id' : trx.raw("'site' as resource_id"),
    )
    .orderBy('f.field_key');
  const groups = new Map(ids.map((id) => [id, [] as Row[]]));
  for (const row of rows) {
    groups.get(row.resource_id)?.push(row);
  }
  return new Map(
    Array.from(groups, ([id, all]) => {
      const data = project(
        all.filter((row) => !row.archived),
        g,
        frame,
      );
      return [
        id,
        { data, all, tag: etag(g.installation, r, id, frame ? 'frame' : 'backend', data) },
      ];
    }),
  );
}

export async function read(trx: Knex, g: Grant, t: Target, frame: boolean) {
  const result = (await batch(trx, g, t.resource, [t.id], frame)).get(t.id);
  check(result, 404, 'MISSING');
  return result;
}

export async function write(
  trx: Knex,
  g: Grant,
  t: Target,
  body: unknown,
  expected: string | undefined,
) {
  const { resource: r, id } = t;
  const patch = patchSchema.parse(body);
  const old = await read(trx, g, t, false);
  match(old.tag, expected);
  const column = parent[r];
  const target = { namespace: g.app, ...(column ? { [column]: id } : {}) };
  const puts = new Map<string, string>();
  const clears: string[] = [];
  if (patch.metafields) {
    const defs: Field[] = await trx(fields(r)).where({ holder: g.installation, archived: false });
    for (const [key, value] of Object.entries(patch.metafields)) {
      const d = defs.find((f) => f.field_key === key);
      check(d, 422, 'UNKNOWN_FIELD');
      if (value === null) {
        clears.push(key);
      } else {
        puts.set(key, encode(d.type, value));
      }
    }
  }
  if (patch.web_metadata || patch.code_injection || patch.well_known) {
    check(r !== 'users', 422, 'NO_PUBLIC_STAFF_OUTPUT');
    const saved = old.all.find((row) => row.type === 'output');
    // A partial edit must never silently erase other sections we cannot decode.
    const existing = saved ? parseStoredOutput(saved.value_text) : {};
    check(existing, 409, 'UNREADABLE_OUTPUT');
    const next = mergeOutput(existing, patch, g, r === 'site');
    if (patch.well_known) {
      try {
        await trx('probe_policy')
          .where({ installation: g.installation })
          .update({ claim: next.well_known ? publication : null });
        if (saved) {
          await trx(values('site'))
            .where({ ...target, field_key: publicKey })
            .update({ claim_conflict: false });
        }
      } catch (error) {
        check((error as { code?: string }).code !== 'ER_DUP_ENTRY', 409, 'CLAIM_CONFLICT');
        throw error;
      }
    }
    if (!saved) {
      await trx(fields(r))
        .insert({
          namespace: g.app,
          field_key: publicKey,
          type: 'output',
          holder: g.installation,
          retention: 'persistent',
          client: 'none',
        })
        .onConflict(['namespace', 'field_key'])
        .ignore();
    }
    puts.set(publicKey, JSON.stringify(next));
  }
  if (clears.length) {
    await trx(values(r)).where(target).whereIn('field_key', clears).del();
  }
  if (puts.size) {
    await trx(values(r))
      .insert(
        Array.from(puts, ([key, value]) => ({
          ...target,
          field_key: key,
          value_text: value,
          written_by_id: g.installation,
        })),
      )
      .onConflict()
      .merge(['value_text', 'written_by_id']);
  }
  const result = await read(trx, g, t, false);
  // Archived values still consume capacity. Validate the merged state inside the
  // transaction so a failure also rolls back the output and any exclusive claim.
  const all = project(result.all, g, false);
  check(Buffer.byteLength(JSON.stringify(all.metafields)) <= 65536, 413, 'FIELD_BYTES');
  return result;
}
