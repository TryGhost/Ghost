import { type ParsedFilter, parseFilter } from './parse';

export class Condition {
  private readonly parsed: ParsedFilter;

  constructor(parsed: ParsedFilter) {
    this.parsed = parsed;
  }

  get node(): ParsedFilter {
    return this.parsed;
  }
}

export function parseCondition(text: string): Condition {
  return new Condition(parseFilter(text));
}

export function isCondition(value: unknown): value is Condition {
  return value instanceof Condition;
}
