import { Factory } from '@/data-factory';

export interface Segment extends Record<string, unknown> {
  id?: string;
  name: string;
  filter: string;
}

export class SegmentFactory extends Factory<Segment, Segment> {
  entityType = 'segments';

  build(options: Partial<Segment> = {}): Segment {
    return { name: options.name ?? 'Segment', filter: options.filter ?? 'status:free' };
  }
}
