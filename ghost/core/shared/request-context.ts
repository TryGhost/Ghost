/** Who made a change: a staff user, or an integration through its API key. */
export interface Actor {
  type: 'user' | 'integration';
  id: string;
}

/** What a command knows about the request that called it. Null when nobody is acting. */
export interface RequestContext {
  actor: Actor | null;
  /** The app installation the request came through, if an app made it. */
  appInstallationId?: string;
}
