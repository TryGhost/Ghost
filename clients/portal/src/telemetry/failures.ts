import type { Owner } from './journeys';

const ownerByCode: Record<string, Owner> = {
  INVALID_OTC: 'buyer',
  OTC_EXPIRED: 'buyer',
  OTC_CODE_ATTEMPTS_RATE_LIMITED: 'buyer',
  OTC_TOTAL_ATTEMPTS_RATE_LIMITED: 'buyer',
  TOKEN_EXPIRED: 'buyer',
  INVALID_TOKEN: 'buyer',
  CANNOT_CHECKOUT_WITH_EXISTING_SUBSCRIPTION: 'buyer',
  STRIPE_NOT_CONFIGURED: 'site',
};

const ownerByType: Record<string, Owner> = {
  TooManyRequestsError: 'buyer',
  ValidationError: 'buyer',
};

const ownerByServerMessage: Record<string, Owner> = {
  'Email is required.': 'buyer',
  'Email is not valid': 'buyer',
  'No member exists with this e-mail address.': 'buyer',
  'This site is invite-only, contact the owner for access.': 'site',
  'This site only accepts paid members.': 'site',
  'This site is not accepting payments at the moment.': 'site',
  'Signups from this email domain are currently restricted.': 'site',
  'Memberships from this email domain are currently restricted.': 'site',
};

function textField(
  value: unknown,
  field: 'code' | 'type' | 'message' | 'name',
): string | undefined {
  if (typeof value !== 'object' || value === null || !(field in value)) {
    return undefined;
  }
  const found: unknown = Reflect.get(value, field);
  return typeof found === 'string' && found !== '' ? found : undefined;
}

export async function refusalIn(response: Response): Promise<unknown> {
  try {
    const body: unknown = await response.clone().json();
    const errors: unknown =
      typeof body === 'object' && body !== null ? Reflect.get(body, 'errors') : [];
    return Array.isArray(errors) ? errors[0] : undefined;
  } catch {
    return undefined;
  }
}

export function classifyFailure(error: unknown): { owner: Owner; errorType: string } {
  const code = textField(error, 'code');
  const type = textField(error, 'type');
  const message = textField(error, 'message');
  const errorType = code ?? type ?? textField(error, 'name') ?? 'Error';

  if (code && ownerByCode[code]) {
    return { owner: ownerByCode[code], errorType };
  }
  if (error instanceof TypeError) {
    return { owner: 'network', errorType };
  }
  if (!code && message && ownerByServerMessage[message]) {
    return { owner: ownerByServerMessage[message], errorType };
  }
  if (type && ownerByType[type]) {
    return { owner: ownerByType[type], errorType };
  }
  return { owner: 'ghost', errorType };
}
