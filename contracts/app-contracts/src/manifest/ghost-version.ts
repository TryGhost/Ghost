import { z } from 'zod';

const MINOR_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const RUNNING_VERSION = /^(\d+)\.(\d+)(?:[.-]|$)/;

/**
 * The oldest Ghost an app runs on, as `major.minor`, such as `7.4`. Ghost adds what apps use in
 * minor releases, so a patch can't be asked for.
 */
export const minGhostVersionField = z
  .string('Expected a Ghost version such as 7.4')
  .regex(MINOR_VERSION, 'Expected a Ghost version such as 7.4, with no patch or prerelease');

/**
 * A running Ghost's version as `major.minor`, or null if it isn't a version. The patch and any
 * prerelease or build are left out, so `7.4.1-rc.0` is `7.4`. Between releases, `main` carries the
 * next patch's prerelease of the last minor, so it counts as that minor until the next is out.
 */
export function minorOf(version: string): { major: number; minor: number } | null {
  const match = RUNNING_VERSION.exec(version);
  return match ? { major: Number(match[1]), minor: Number(match[2]) } : null;
}

/** Whether a Ghost running `running`, as `minorOf` reads it, is older than `minimum`. */
export function isOlderThan(running: { major: number; minor: number }, minimum: string): boolean {
  const required = minorOf(minimum)!;
  return running.major !== required.major
    ? running.major < required.major
    : running.minor < required.minor;
}

/** The minimum version a manifest names, if it names one in the right format. */
export function minGhostVersionOf(input: unknown): string | undefined {
  if (typeof input !== 'object' || input === null || !('min_ghost_version' in input)) {
    return undefined;
  }
  const parsed = minGhostVersionField.safeParse(input.min_ghost_version);
  return parsed.success ? parsed.data : undefined;
}
