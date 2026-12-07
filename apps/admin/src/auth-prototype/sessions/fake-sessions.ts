/**
 * The demo's signed-in sessions. In Ghost each one is a `user_sessions` row:
 * the browser and system come from its user agent (as the sign-in code email
 * already does), the place from its IP, and "last active" from `updated_at`.
 */
export interface DemoSession {
  id: string;
  /** Picks the icon. Worked out from the user agent. */
  kind: 'laptop' | 'phone' | 'tablet';
  /** Browser and system, like "Chrome on macOS". */
  name: string;
  /** Approximate, from the IP address. */
  location: string;
  lastActive: string;
}

/** The session you're using to look at the list. It can't be signed out from here. */
export const CURRENT_SESSION: DemoSession = {
  id: 'current',
  kind: 'laptop',
  name: 'Chrome on macOS',
  location: 'Amsterdam, Netherlands',
  lastActive: 'Active now',
};

/** Everything else you're signed in on, newest first. The panel shows the first few. */
export const OTHER_SESSIONS: DemoSession[] = [
  {
    id: 'iphone',
    kind: 'phone',
    name: 'Safari on iPhone',
    location: 'Budapest, Hungary',
    lastActive: '2 hours ago',
  },
  {
    id: 'ipad',
    kind: 'tablet',
    name: 'Safari on iPad',
    location: 'Lisbon, Portugal',
    lastActive: 'Yesterday',
  },
  {
    id: 'windows',
    kind: 'laptop',
    name: 'Firefox on Windows',
    location: 'London, United Kingdom',
    lastActive: '12 days ago',
  },
];
