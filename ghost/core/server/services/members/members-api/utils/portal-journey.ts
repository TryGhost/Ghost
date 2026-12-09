const shape = /^[0-9a-f]{32}\.[a-z0-9_.]{1,96}$/;

export function portalJourneyIn(returnUrl: unknown): string | undefined {
  if (typeof returnUrl !== 'string') {
    return undefined;
  }
  try {
    const journey = new URL(returnUrl).searchParams.get('portal_journey');
    return journey && shape.test(journey) ? journey : undefined;
  } catch {
    return undefined;
  }
}
