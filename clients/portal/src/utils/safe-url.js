/**
 * Whether a value is an absolute http or https URL
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function isHttpUrl(value) {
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
