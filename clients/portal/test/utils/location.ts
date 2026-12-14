import { onTestFinished } from 'vitest';

/**
 * Replaces `window.location` with `stub` until the current test finishes, then puts the original
 * back. Call it in a test or a `beforeEach`.
 */
export function stubLocation(stub: Partial<Location>): void {
  const original = Object.getOwnPropertyDescriptor(window, 'location');
  Object.defineProperty(window, 'location', { value: stub, writable: true, configurable: true });
  onTestFinished(() => {
    if (original) {
      Object.defineProperty(window, 'location', original);
    } else {
      Reflect.deleteProperty(window, 'location');
    }
  });
}
