// A contract holds formats, types and validation only. Replace this example
// with the shape that crosses the contract's boundary.
export interface Example {
  id: string;
}

export function isExample(value: unknown): value is Example {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { id?: unknown }).id === 'string'
  );
}
