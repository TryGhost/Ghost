import assert from 'node:assert/strict';
import { z } from 'zod';
import { users } from '../../../../../../../../../core/server/api/endpoints/utils/serializers/output/schemas/api-contracts/admin';
import schema from '../../../../../../../../../core/server/data/schema/schema';

// No response returns these
const NEVER_RETURNED = ['password', 'visibility', 'locale'];

const columnsOf = (table: object) => Object.keys(table).filter((key) => !key.startsWith('@@'));

// The user record is enforced for every reader, and a field it leaves out is removed from every
// response without a report
describe('Unit: the staff user record', function () {
  it('declares every column of the users table that a response returns', function () {
    const declared = Object.keys(users.record.shape);
    const missing = columnsOf(schema.users).filter(
      (column) => !NEVER_RETURNED.includes(column) && !declared.includes(column),
    );

    assert.deepEqual(missing, []);
  });

  it('declares every column of the roles table for a role it includes', function () {
    const { roles } = users.recordFor(['roles']).shape as { roles: z.ZodArray<z.ZodObject> };
    const declared = Object.keys(roles.element.shape);

    assert.deepEqual(
      columnsOf(schema.roles).filter((column) => !declared.includes(column)),
      [],
    );
  });
});
