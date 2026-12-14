/**
 * Get an own property of an object.
 */
export const getOwn = <T extends object, K extends keyof T>(obj: T, key: K): undefined | T[K] =>
  Object.hasOwn(obj, key) ? obj[key] : undefined;
