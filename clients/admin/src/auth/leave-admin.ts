/** Leaves Admin for another site, such as an identity provider that sends the browser back. */
export function leaveAdmin(url: string): void {
  window.location.assign(url);
}
