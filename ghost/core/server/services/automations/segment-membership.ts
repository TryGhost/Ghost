import segments from '../segments';

export const getMemberIdsInSegment = async (segmentId: string): Promise<readonly string[]> =>
  (await segments.service.members(segmentId)).memberIds;

export const isMemberInSegment = (memberId: string, segmentId: string): Promise<boolean> =>
  segments.service.hasMember(segmentId, memberId);
