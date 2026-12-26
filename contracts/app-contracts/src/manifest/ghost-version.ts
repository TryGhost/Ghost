import { z } from 'zod';

const MINOR_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

/** The oldest Ghost an app runs on, as `major.minor`, since apps get new things in minors. */
export const minGhostVersionField = z
  .string('Expected a Ghost version such as 7.4')
  .regex(MINOR_VERSION, 'Expected a Ghost version such as 7.4, with no patch or prerelease');

export const isMinorVersion = (version: string) => MINOR_VERSION.test(version);

/** Whether `version` is older than `minimum`, both as `major.minor`. */
export function isOlderThan(version: string, minimum: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number);
  const [minMajor = 0, minMinor = 0] = minimum.split('.').map(Number);
  return major !== minMajor ? major < minMajor : minor < minMinor;
}

export function minGhostVersionOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || !('min_ghost_version' in input)) {
    return undefined;
  }
  const parsed = minGhostVersionField.safeParse(input.min_ghost_version);
  return parsed.success ? parsed.data : undefined;
}
