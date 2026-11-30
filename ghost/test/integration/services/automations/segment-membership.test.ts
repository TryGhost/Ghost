import ObjectId from 'bson-objectid';
import type { Knex } from 'knex';
import { randomUUID } from 'node:crypto';
import segments from '../../../../core/server/services/segments';
import {
  getMemberIdsInSegment,
  isMemberInSegment,
} from '../../../../core/server/services/automations/segment-membership';
// @ts-expect-error This module lacks type definitions.
import testUtils from '../../../utils';
// @ts-expect-error This module lacks type definitions.
import * as dbUtils from '../../../utils/db-utils';

describe('segment membership', function () {
  const knex: Knex = testUtils.knex;
  const now = new Date('2026-01-02T03:04:05Z');
  const segmentId = ObjectId().toHexString();
  const freeMemberIds = [ObjectId().toHexString(), ObjectId().toHexString()].sort();
  const paidMemberId = ObjectId().toHexString();

  const createMember = (id: string, status: string) => ({
    id,
    uuid: randomUUID(),
    transient_id: randomUUID(),
    email: `${id}@example.com`,
    status,
    created_at: now,
    updated_at: now,
  });

  beforeAll(async function () {
    await dbUtils.reset({ truncate: true });
    await testUtils.setup('default')();
    await segments.init();
    await knex('members').insert([
      ...freeMemberIds.map((id) => createMember(id, 'free')),
      createMember(paidMemberId, 'paid'),
    ]);
    await knex('segments').insert({
      id: segmentId,
      name: 'Free members',
      slug: 'free-members',
      filter: 'status:free',
      sort_order: 0,
      created_at: now,
      updated_at: now,
    });
  });

  afterAll(async function () {
    await knex('segments').where('id', segmentId).delete();
    await knex('members')
      .whereIn('id', [...freeMemberIds, paidMemberId])
      .delete();
  });

  describe('getMemberIdsInSegment', function () {
    it('yields the IDs of the members in the segment', async function () {
      const memberIds: string[] = [];
      for await (const batch of getMemberIdsInSegment(segmentId)) {
        memberIds.push(...batch);
      }

      expect(memberIds).toEqual(freeMemberIds);
    });

    it('pages through segments with more members than fit in one page', async function () {
      const manyId = ObjectId().toHexString();
      const manyMemberIds = Array.from({ length: 1001 }, () => ObjectId().toHexString()).sort();
      await knex.batchInsert(
        'members',
        manyMemberIds.map((id) => createMember(id, 'comped')),
        250,
      );
      await knex('segments').insert({
        id: manyId,
        name: 'Comped members',
        slug: 'comped-members',
        filter: 'status:comped',
        sort_order: 1,
        created_at: now,
        updated_at: now,
      });
      try {
        const batchSizes: number[] = [];
        const memberIds: string[] = [];
        for await (const batch of getMemberIdsInSegment(manyId)) {
          batchSizes.push(batch.length);
          memberIds.push(...batch);
        }

        expect(batchSizes).toEqual([1000, 1]);
        expect(memberIds).toEqual(manyMemberIds);
      } finally {
        await knex('segments').where('id', manyId).delete();
        await knex('members').whereIn('id', manyMemberIds).delete();
      }
    });

    it('rejects for a segment that does not exist', async function () {
      const iterator = getMemberIdsInSegment(ObjectId().toHexString())[Symbol.asyncIterator]();

      await expect(iterator.next()).rejects.toMatchObject({ errorType: 'NotFoundError' });
    });
  });

  describe('isMemberInSegment', function () {
    it('is true for a member in the segment', async function () {
      await expect(isMemberInSegment(freeMemberIds[0], segmentId)).resolves.toBe(true);
    });

    it('is false for a member outside the segment', async function () {
      await expect(isMemberInSegment(paidMemberId, segmentId)).resolves.toBe(false);
    });

    it('is false for a member that does not exist', async function () {
      await expect(isMemberInSegment(ObjectId().toHexString(), segmentId)).resolves.toBe(false);
    });
  });
});
