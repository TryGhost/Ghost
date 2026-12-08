/** Whether a key press was an attempt to write somewhere that takes no writing. */
export function isRefusedTyping(event: KeyboardEvent): boolean {
  // Autofill sends keydown events with no key.
  if (typeof event.key !== 'string' || event.key.length !== 1 || event.key === ' ') {
    return false;
  }
  if (event.metaKey || event.ctrlKey || event.altKey) {
    return false;
  }
  const target = event.target;
  if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
    return target.readOnly;
  }
  return !(target instanceof HTMLElement && target.isContentEditable);
}
