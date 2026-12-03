import { Job } from '../../jobs-service/job';

export default class CleanPendingCheckoutsJob extends Job {
  static type = 'clean-pending-checkouts';
}
