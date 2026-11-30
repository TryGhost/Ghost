import segments from '../segments';
// @ts-expect-error Models currently lack type definitions.
import { Member } from '../../models';

const PAGE_SIZE = 1000;

const findMemberIds = async (filter: string, limit: number): Promise<string[]> => {
  const result = (await Member.findPage({
    filter,
    columns: ['id'],
    order: 'id asc',
    limit,
    skipPagination: true,
  })) as { data: Array<{ id: string }> };
  return result.data.map((member) => member.id);
};

// TODO: Replace this with an internal API from the segments service once it has one.
export async function* getMemberIdsInSegment(segmentId: string): AsyncIterable<string[]> {
  const segment = await segments.service.read(segmentId);

  let memberIds = await findMemberIds(segment.filter, PAGE_SIZE);
  while (memberIds.length > 0) {
    yield memberIds;
    if (memberIds.length < PAGE_SIZE) {
      return;
    }
    memberIds = await findMemberIds(`(${segment.filter})+id:>'${memberIds.at(-1)}'`, PAGE_SIZE);
  }
}

// TODO: Replace this with an internal API from the segments service once it has one.
export async function isMemberInSegment(memberId: string, segmentId: string): Promise<boolean> {
  const segment = await segments.service.read(segmentId);
  const memberIds = await findMemberIds(`(${segment.filter})+id:'${memberId}'`, 1);
  return memberIds.length > 0;
}
