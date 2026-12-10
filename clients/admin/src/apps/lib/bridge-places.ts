import type { Place } from '@tryghost/app-contracts/bridge';

/**
 * A place with a route in Admin. An install opens Admin's review of the app in a tab of its own,
 * and only for the marketplace.
 */
export type RoutedPlace = Exclude<Place, { install: unknown }>;

/** Whether Admin has a route for `place`. */
export function isRoutedPlace(place: Place): place is RoutedPlace {
  return !('install' in place);
}

/**
 * Returns the Admin route for each place an app can open. Admin owns this mapping, so a place's
 * route can change without any app changing. Every routed place is listed here, so a place added to
 * the bridge doesn't compile until it has a route or `RoutedPlace` leaves it out.
 */
export function placeRoute(place: RoutedPlace): string {
  if ('post' in place) {
    return `/editor/post/${place.post.id}`;
  }
  if ('page' in place) {
    return `/editor/page/${place.page.id}`;
  }
  if ('member' in place) {
    return `/members/${place.member.id}`;
  }
  if ('apps' in place) {
    return '/apps';
  }
  const unrouted: never = place;
  throw new Error(`No route for the place ${JSON.stringify(unrouted)}`);
}
