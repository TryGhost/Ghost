import type { ParsedFilter } from './parse';

export class Condition {
  private readonly parsed: ParsedFilter;

  constructor(parsed: ParsedFilter) {
    this.parsed = parsed;
  }

  get node(): ParsedFilter {
    return this.parsed;
  }
}
