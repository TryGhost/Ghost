import type { Knex } from 'knex';
import { z } from 'zod';
import { read, write } from './fields';
import { check, grants, unpack } from './policy';

const onboarding = z.object({
  apOnboarding: z
    .object({
      welcomeStepsFinished: z.boolean().optional(),
      exploreExplainerClosed: z.boolean().optional(),
    })
    .optional(),
});

// One-time Core migration, not a way for an app to read users.accessibility.
// The caller supplies the operator-pinned Network installation, never a request parameter.
export async function migrateOnboarding(db: Knex, network: string, user: string) {
  return db.transaction(async (trx) => {
    const row = await trx('users').where({ id: user }).forUpdate().first('accessibility');
    if (!row?.accessibility) {
      return;
    }
    const source = onboarding.parse(JSON.parse(row.accessibility)).apOnboarding;
    if (!source) {
      return;
    }
    const approved = await grants(trx)
      .where({ 'p.installation': network, 'a.current_app_id': 'org.example.network' })
      .forUpdate()
      .first();
    check(approved, 403, 'NETWORK_REQUIRED');
    const g = unpack(approved);
    const target = { resource: 'users' as const, id: user };
    const current = await read(trx, g, target, false);
    const updates = Object.entries({
      welcome_steps_finished: source.welcomeStepsFinished,
      explore_explainer_closed: source.exploreExplainerClosed,
    }).filter(
      ([key, value]) => value !== undefined && !Object.hasOwn(current.data.metafields, key),
    );
    if (updates.length) {
      await write(trx, g, target, { metafields: Object.fromEntries(updates) }, current.tag);
    }
  });
}
