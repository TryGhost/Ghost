import { Job } from '../../jobs-service/job';

export default class SegmentEnteredCheckJob extends Job {
  static type = 'segment-entered-check';
}
