/**
 * The system slots a site can fill. A slot is a part of Admin that an app provides, such as the
 * marketplace that `/apps/browse` shows. The site's own config names the app for each slot, so
 * no publisher installs or approves it, and it can't be uninstalled. Filling a slot gives the
 * app the slot's own routes, in `SLOT_APP_ROUTES`, on top of its scopes'.
 */
export const APP_SLOTS = ['marketplace'] as const;

export type AppSlot = (typeof APP_SLOTS)[number];
