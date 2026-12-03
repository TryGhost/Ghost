/**
 * Whether a value is an absolute http or https URL
 */
export function isHttpUrl(value: unknown): boolean {
  if (typeof value !== 'string' || !value) {
    return false;
  }

  try {
    const { protocol } = new URL(value);
    return protocol === 'https:' || protocol === 'http:';
  } catch (e) {
    return false;
  }
}
