import type { PortalDefaultPlan } from '../utils/gift-subscriptions';
import type { SiteRequirement } from '../utils/tier-requirements';

/** A plan a site can offer in Portal. */
export type PortalPlan = 'free' | PortalDefaultPlan;

export type MembersSignupAccess = 'all' | 'paid' | 'invite' | 'none';

/** A tier price as Portal builds it from a tier's `monthly_price` or `yearly_price` amount. */
export type ProductPrice = {
  id: string;
  active: boolean;
  type: 'recurring';
  nickname: string;
  currency: string;
  amount: number;
  interval: 'month' | 'year';
  /** Added by `getAvailableProducts` and `getAllProductsForSite`. */
  currency_symbol?: string;
  description?: string | null;
  stripe_price_id?: string;
  stripe_product_id?: string;
};

export type Benefit = {
  id?: string;
  name: string;
};

/**
 * A tier, free or paid, as `site.products` holds it once `transformApiSiteData` has run. A free tier
 * has no prices, and a paid tier's price is null when the tier has no amount for that cadence.
 */
export type Product = {
  id: string;
  name: string;
  description: string | null;
  type: 'free' | 'paid';
  slug?: string;
  active?: boolean;
  visibility?: 'public' | 'none';
  welcome_page_url?: string | null;
  trial_days?: number | null;
  currency?: string | null | undefined;
  /** Missing when the Content API listed the tier without benefits. */
  benefits?: Benefit[] | undefined;
  monthly_price?: ProductPrice | null;
  yearly_price?: ProductPrice | null;
  monthlyPrice?: ProductPrice | null | undefined;
  yearlyPrice?: ProductPrice | null | undefined;
  requirements?: SiteRequirement[];
};

/** A tier that has both prices, as `getAvailableProducts` and `getAllProductsForSite` return them. */
export type PricedProduct = Product & {
  monthlyPrice: ProductPrice;
  yearlyPrice: ProductPrice;
};

/**
 * The placeholder `getSiteProducts` puts first in the list when the site offers free signup. It is
 * not a tier: it has no name, description or benefits.
 */
export type FreeProductPlaceholder = {
  id: 'free';
  type: 'free';
};

/** A price a member can pick at signup, as `getAvailablePrices` returns it. */
export type AvailablePrice = ProductPrice & {
  price_id: string;
  /** In the currency's major unit. */
  price: number;
  name: string;
  currency_symbol: string;
};

/** The free plan `getSitePrices` lists first when the site offers free signup. */
type FreePrice = {
  id: 'free';
  type: 'free';
  price: 0;
  amount: 0;
  name: string;
  currency: string;
  currency_symbol: string;
};

/** A plan `getSitePrices` lists. */
export type SitePrice = FreePrice | AvailablePrice;

/** The two prices the preview URL can set for a site that has no tiers. `active` is `1`. */
type PreviewPrice = {
  id: 'monthly' | 'yearly';
  stripe_price_id: string;
  stripe_product_id: string;
  active: number;
  nickname: string;
  currency: string;
  amount: number;
  type: 'recurring';
  interval: 'month' | 'year';
};

export type Newsletter = {
  id: string;
  uuid: string;
  name: string;
  description: string | null;
  slug?: string;
  sender_email?: string | null;
  subscribe_on_signup?: boolean;
  visibility?: string;
  sort_order: number;
  paid?: boolean;
};

export type TransistorPortalSettings = {
  enabled?: boolean;
  heading?: string | null | undefined;
  description?: string | null | undefined;
  button_text?: string | null | undefined;
  url_template?: string | null | undefined;
};

/**
 * The site as Portal holds it: the Content API's public settings, the site's newsletters and
 * tiers, and whatever the preview URL or a Portal link adds.
 *
 * Every field is optional because `api.init` swallows a failed settings, tiers or newsletters
 * request and carries on with an empty site. Ghost sends a setting it has no value for as null.
 */
export type Site = {
  url?: string;
  title?: string;
  description?: string | null;
  logo?: string | null;
  icon?: string | null;
  accent_color?: string | null;
  locale?: string | undefined;
  timezone?: string;
  members_signup_access?: string;
  paid_members_enabled?: boolean;
  donations_enabled?: boolean;
  members_support_address?: string | null;
  support_email_address?: string | null;
  default_email_address?: string | null;
  firstpromoter_account?: string | null;
  portal_button?: boolean;
  portal_name?: boolean;
  portal_button_style?: string;
  portal_button_icon?: string | null;
  portal_button_signup_text?: string | null;
  portal_signup_terms_html?: string | null;
  portal_signup_checkbox_required?: boolean;
  portal_signup_gift_promotion?: boolean;
  portal_account_gift_promotion?: boolean;
  portal_plans?: string[] | undefined;
  portal_default_plan?: string;
  /** The ids of the paid tiers Portal offers. Null when the preview URL leaves it out. */
  portal_products?: Array<string | Product> | null;
  comments_enabled?: 'off' | 'all' | 'paid' | boolean;
  recommendations_enabled?: boolean;
  outbound_link_tagging?: boolean;
  editor_default_email_recipients?: string | null;
  labs?: { automations?: boolean; [flag: string]: boolean | undefined };
  transistor_portal_enabled?: boolean;
  transistor_portal_heading?: string | null;
  transistor_portal_description?: string | null;
  transistor_portal_button_text?: string | null;
  transistor_portal_url_template?: string | null;
  newsletters?: Newsletter[];
  /** The tiers as `transformApiTiersData` left them, before `monthlyPrice` and `yearlyPrice`. */
  tiers?: Product[];
  products?: Product[] | undefined;
  /** Legacy pricing, merged from the preview URL and dev fixtures; empty for a live site. */
  plans?: {
    monthly?: number;
    yearly?: number;
    currency?: string;
    currency_symbol?: string;
  };
  portal_sentry?: { dsn?: string; env?: string } | null;
  portal_version?: string;
  version?: string;
  // Set only by the preview URL.
  prices?: PreviewPrice[];
  disableBackground?: boolean;
  preview_theme?: string;
  transistor_portal_settings?: TransistorPortalSettings;
};
