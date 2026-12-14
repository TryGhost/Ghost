export type OfferType = 'percent' | 'fixed' | 'trial';

export type OfferDuration = 'once' | 'repeating' | 'forever' | 'trial';

export type ApiOffer = {
  id: string;
  name: string;
  code: string;
  display_title: string;
  display_description: string;
  type: OfferType;
  cadence: 'month' | 'year';
  /** A percentage, an amount in the currency's minor unit, or a number of trial days. */
  amount: number;
  duration: OfferDuration;
  duration_in_months: number | null;
  currency_restriction: boolean;
  currency: string | null;
  status: 'active' | 'archived';
  redemption_type: 'signup' | 'retention';
  /** Null for a retention offer that applies to every tier. */
  tier: { id: string; name: string } | null;
};

export type Offer = Partial<
  Omit<ApiOffer, 'type' | 'cadence' | 'duration' | 'status' | 'redemption_type' | 'tier'>
> & {
  type?: string;
  cadence?: string;
  duration?: string;
  status?: string;
  redemption_type?: string;
  tier?: { id: string; name?: string } | null;
};
