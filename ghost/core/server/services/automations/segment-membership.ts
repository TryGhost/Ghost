import segments from '../segments';
import { SegmentId } from '../segments/models';

export const getMemberIdsInSegment = async (segmentId: string): Promise<readonly string[]> =>
  (await segments.service.members(SegmentId.parse(segmentId))).memberIds;

export const isMemberInSegment = (memberId: string, segmentId: string): Promise<boolean> =>
  segments.service.hasMember(SegmentId.parse(segmentId), memberId);
