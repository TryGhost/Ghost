import { BaseSequencer, type TestSpecification } from 'vitest/node';

import timings from './timings.json';

const recorded: Record<string, number> = timings;
const known = Object.values(recorded).sort((a, b) => a - b);
const median = known[Math.floor(known.length / 2)] ?? 1;

/**
 * Shards by recorded file duration instead of Vitest's path hash, which can put
 * the slowest files in one shard. Files missing from timings.json count as the
 * median.
 */
export class ShardSequencer extends BaseSequencer {
  private key(spec: TestSpecification): string {
    const root = `${this.ctx.config.root}/`;
    return spec.moduleId.startsWith(root) ? spec.moduleId.slice(root.length) : spec.moduleId;
  }

  private duration(spec: TestSpecification): number {
    return recorded[this.key(spec)] ?? median;
  }

  shard(files: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.ctx.config.shard!;
    const loads = new Array<number>(count).fill(0);
    const mine: TestSpecification[] = [];
    const longestFirst = [...files].sort(
      (a, b) => this.duration(b) - this.duration(a) || (this.key(a) < this.key(b) ? -1 : 1),
    );
    for (const spec of longestFirst) {
      const bin = loads.indexOf(Math.min(...loads));
      loads[bin] += this.duration(spec);
      if (bin === index - 1) {
        mine.push(spec);
      }
    }
    return Promise.resolve(mine);
  }

  sort(files: TestSpecification[]): Promise<TestSpecification[]> {
    const sorted = [...files].sort(
      (a, b) =>
        a.project.config.sequence.groupOrder - b.project.config.sequence.groupOrder ||
        (a.project.name === b.project.name ? 0 : a.project.name < b.project.name ? -1 : 1) ||
        this.duration(b) - this.duration(a),
    );
    return Promise.resolve(sorted);
  }
}
