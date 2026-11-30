import segments from '../segments';
// @ts-expect-error Models currently lack type definitions.
import { Member } from '../../models';

const PAGE_SIZE = 1000;

type MemberPage = {
  data: Array<{ id: string }>;
  meta: { pagination: { next: number | null } };
};

// TODO: Replace this with an internal API from the segments service once it has one. Paging by
// offset can skip or repeat members whose data changes while we page.
export async function* getMemberIdsInSegment(segmentId: string): AsyncIterable<string[]> {
  const segment = await segments.service.read(segmentId);

  let page: number | null = 1;
  while (page !== null) {
    const result = (await Member.findPage({
      filter: segment.filter,
      columns: ['id'],
      order: 'id asc',
      limit: PAGE_SIZE,
      page,
    })) as MemberPage;
    const memberIds = result.data.map((member) => member.id);
    if (memberIds.length > 0) {
      yield memberIds;
    }
    page = result.meta.pagination.next;
  }
}

// TODO: Replace this with an internal API from the segments service once it has one.
export async function isMemberInSegment(memberId: string, segmentId: string): Promise<boolean> {
  const segment = await segments.service.read(segmentId);

  const result = (await Member.findPage({
    filter: `(${segment.filter})+id:'${memberId}'`,
    columns: ['id'],
    limit: 1,
  })) as MemberPage;

  return result.data.length > 0;
}
