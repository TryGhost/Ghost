/* eslint-disable camelcase */

import type { PortalDefaultPlan } from './gift-subscriptions';
import type {
  Discount,
  EmailSuppression,
  Member,
  MemberNewsletter,
  NextPayment,
  Subscription,
  SubscriptionPrice,
} from '../types/member';
import type { ApiOffer, OfferDuration, OfferType } from '../types/offer';
import type {
  Benefit,
  MembersSignupAccess,
  Newsletter,
  PortalPlan,
  Product,
  ProductPrice,
  Site,
} from '../types/site';

export type FixturePrice = ProductPrice & {
  description: string | null;
  stripe_price_id: string;
  stripe_product_id: string;
};

export type FixtureBenefit = Required<Benefit>;

type FixtureProductBase = Product & {
  id: string;
  name: string;
  description: string;
  benefits: FixtureBenefit[];
  trial_days: number | null;
};

/** A paid tier as `getProductData` builds it. */
export type FixturePaidProduct = FixtureProductBase & {
  type: 'paid';
  monthlyPrice: FixturePrice;
  yearlyPrice: FixturePrice;
};

/** A free tier as `getProductData` builds it with `type: 'free'`: it keeps its fields but has no prices. */
export type FixtureFreeTier = FixtureProductBase & {
  type: 'free';
  monthlyPrice: null;
  yearlyPrice: null;
};

/** A free tier as `getFreeProduct` builds it: no prices and no trial days. */
export type FixtureFreeProduct = Product & {
  id: string;
  name: string;
  type: 'free';
  description: string;
  benefits: FixtureBenefit[];
  monthlyPrice?: never;
  yearlyPrice?: never;
};

export type FixtureNewsletter = Newsletter & {
  description: string;
  slug: string;
  sender_email: string | null;
  subscribe_on_signup: boolean;
  visibility: string;
};

export type FixturePost = {
  id: string;
  title: string;
  excerpt: string;
  slug: string;
  featured: boolean;
};

export type FixtureOffer = ApiOffer & { tier: { id: string; name: string } };

type SiteLabs = NonNullable<Site['labs']>;

type SiteOptions = {
  title?: string | undefined;
  description?: string | undefined;
  logo?: string | undefined;
  icon?: string | undefined;
  url?: string | undefined;
  plans?: { monthly: number; yearly: number; currency: string } | undefined;
  products?: Product[] | undefined;
  portalProducts?: Array<string | Product> | undefined;
  accentColor?: string | undefined;
  portalPlans?: PortalPlan[] | undefined;
  portalDefaultPlan?: PortalDefaultPlan | '' | undefined;
  membersSignupAccess?: MembersSignupAccess | undefined;
  freePriceName?: string | undefined;
  freePriceDescription?: string | undefined;
  paidMembersEnabled?: boolean | undefined;
  portalButton?: boolean | undefined;
  portalName?: boolean | undefined;
  portalButtonIcon?: string | undefined;
  portalButtonSignupText?: string | undefined;
  portalButtonStyle?: string | undefined;
  membersSupportAddress?: string | undefined;
  editorDefaultEmailRecipients?: string | undefined;
  newsletters?: Newsletter[] | undefined;
  posts?: FixturePost[] | undefined;
  /** Anything but `'off'` turns comments on; the dev fixtures pass `true`. */
  commentsEnabled?: NonNullable<Site['comments_enabled']> | boolean | undefined;
  recommendations?: object[] | undefined;
  recommendationsEnabled?: boolean | undefined;
  labs?: SiteLabs | undefined;
};

/** A site as `getSiteData` builds it: every field it sets is present. */
export type FixtureSite = Site & {
  title: string;
  description: string;
  logo: string;
  icon: string;
  accent_color: string;
  url: string;
  plans: { monthly: number; yearly: number; currency: string };
  products: Product[];
  portal_products: Array<string | Product>;
  members_signup_access: MembersSignupAccess;
  free_price_name: string;
  free_price_description: string;
  paid_members_enabled: boolean;
  portal_button: boolean;
  portal_name: boolean;
  portal_plans: PortalPlan[];
  portal_default_plan?: PortalDefaultPlan;
  portal_button_icon: string;
  portal_button_signup_text: string;
  portal_button_style: string;
  members_support_address: string;
  comments_enabled: NonNullable<Site['comments_enabled']>;
  newsletters: Newsletter[];
  recommendations: object[];
  recommendations_enabled: boolean;
  labs: SiteLabs;
  editor_default_email_recipients: string;
  posts: FixturePost[];
};

export const sites = {
  singleProduct: getSiteData({
    products: getProductsData({ numOfProducts: 1 }),
  }),
};

export function objectId(): string {
  const timestamp = ((new Date().getTime() / 1000) | 0).toString(16);
  return (
    timestamp +
    'xxxxxxxxxxxxxxxx'
      .replace(/[x]/g, function () {
        return ((Math.random() * 16) | 0).toString(16);
      })
      .toLowerCase()
  );
}

export function generateUuid(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getSiteData({
  title = 'The Blueprint',
  description = 'Thoughts, stories and ideas.',
  logo = 'https://static.ghost.org/v4.0.0/images/ghost-orb-1.png',
  icon = 'https://static.ghost.org/v4.0.0/images/ghost-orb-1.png',
  url = 'https://portal.localhost',
  plans = {
    monthly: 5000,
    yearly: 150000,
    currency: 'USD',
  },
  products = getProductsData({ numOfProducts: 1 }),
  portalProducts = products.map((p) => p.id),
  accentColor: accent_color = '#45C32E',
  portalPlans: portal_plans = ['free', 'monthly', 'yearly'],
  portalDefaultPlan: portal_default_plan = '',
  membersSignupAccess: members_signup_access = 'all',
  freePriceName: free_price_name = 'Free',
  freePriceDescription: free_price_description = 'Free preview',
  paidMembersEnabled: paid_members_enabled = true,
  portalButton: portal_button = true,
  portalName: portal_name = true,
  portalButtonIcon: portal_button_icon = 'icon-1',
  portalButtonSignupText: portal_button_signup_text = 'Subscribe now',
  portalButtonStyle: portal_button_style = 'icon-and-text',
  membersSupportAddress: members_support_address = 'support@example.com',
  editorDefaultEmailRecipients: editor_default_email_recipients = 'visibility',
  newsletters = [],
  posts = getPostsData(),
  commentsEnabled,
  recommendations = [],
  recommendationsEnabled,
  labs = {},
}: SiteOptions = {}): FixtureSite {
  return {
    title,
    description,
    logo,
    icon,
    accent_color,
    url,
    plans,
    products,
    portal_products: portalProducts,
    members_signup_access,
    free_price_name,
    free_price_description,
    paid_members_enabled,
    portal_button,
    portal_name,
    portal_plans,
    ...(portal_default_plan ? { portal_default_plan } : {}),
    portal_button_icon,
    portal_button_signup_text,
    portal_button_style,
    members_support_address,
    comments_enabled: commentsEnabled !== 'off',
    newsletters,
    recommendations,
    recommendations_enabled: !!recommendationsEnabled,
    labs,
    editor_default_email_recipients,
    posts,
  };
}

type OfferOptions = {
  name?: string | undefined;
  code?: string | undefined;
  displayTitle?: string | undefined;
  displayDescription?: string | undefined;
  type?: OfferType | undefined;
  cadence?: ApiOffer['cadence'] | undefined;
  amount?: number | undefined;
  duration?: OfferDuration | undefined;
  durationInMonths?: number | null | undefined;
  currencyRestriction?: boolean | undefined;
  currency?: string | null | undefined;
  status?: ApiOffer['status'] | undefined;
  tierId?: string | undefined;
  tierName?: string | undefined;
  redemptionType?: ApiOffer['redemption_type'] | undefined;
};

export function getOfferData({
  name = 'Black Friday',
  code = 'black-friday',
  displayTitle = 'Black Friday Sale!',
  displayDescription = 'Special deal for Black Friday. Subscribe now for only $15 per month and get additional benefits like accessing our podcast.',
  type = 'percent',
  cadence = 'month',
  amount = 50,
  duration = 'repeating',
  durationInMonths = null,
  currencyRestriction = false,
  currency = null,
  status = 'active',
  tierId = '',
  tierName = 'Basic',
  redemptionType = 'signup',
}: OfferOptions = {}): FixtureOffer {
  return {
    id: `offer_${objectId()}`,
    name,
    code,
    display_title: displayTitle,
    display_description: displayDescription,
    type,
    cadence,
    amount,
    duration,
    duration_in_months: durationInMonths,
    currency_restriction: currencyRestriction,
    currency,
    status,
    tier: {
      id: `${tierId}`,
      name: tierName,
    },
    redemption_type: redemptionType,
  };
}

type NextPaymentOptions = {
  originalAmount?: number | undefined;
  amount?: number | undefined;
  interval?: string | undefined;
  currency?: string | undefined;
  discount?: Discount | null | undefined;
};

export function getNextPaymentData({
  originalAmount = 500,
  amount = 500,
  interval = 'month',
  currency = 'USD',
  discount = null,
}: NextPaymentOptions = {}): NextPayment {
  return {
    original_amount: originalAmount,
    amount,
    interval,
    currency,
    discount,
  };
}

type DiscountOptions = {
  offerId?: string | undefined;
  start?: string | undefined;
  end?: string | null | undefined;
  duration?: OfferDuration | undefined;
  durationInMonths?: number | null | undefined;
  type?: OfferType | undefined;
  amount?: number | undefined;
};

export function getDiscountData({
  offerId = `offer_${objectId()}`,
  start = '2025-01-01T00:00:00.000Z',
  end = null,
  duration = 'forever',
  durationInMonths = null,
  type = 'percent',
  amount = 20,
}: DiscountOptions = {}): Discount {
  return {
    offer_id: offerId,
    start,
    end,
    duration,
    ...(duration === 'repeating' ? { duration_in_months: durationInMonths ?? 1 } : {}),
    type,
    amount,
  };
}

type MemberOptions = {
  name?: string | undefined;
  email?: string | undefined;
  firstname?: string | undefined;
  subscriptions?: Subscription[] | undefined;
  paid?: boolean | undefined;
  status?: Member['status'] | undefined;
  avatarImage?: string | undefined;
  subscribed?: boolean | undefined;
  email_suppression?: EmailSuppression | undefined;
  newsletters?: MemberNewsletter[] | undefined;
};

/** A member as `getMemberData` builds it: every field it sets is present. */
export type FixtureMember = Member & {
  name: string;
  firstname: string;
  avatar_image: string;
  email_suppression: EmailSuppression;
  newsletters: MemberNewsletter[];
};

export function getMemberData({
  name = 'Jamie Larson',
  email = 'jamie@example.com',
  firstname = 'Jamie',
  subscriptions = [],
  paid = false,
  status,
  avatarImage: avatar_image = '',
  subscribed = true,
  email_suppression = {
    suppressed: false,
    info: null,
  },
  newsletters = [],
}: MemberOptions = {}): FixtureMember {
  const member = {
    uuid: generateUuid(),
    email,
    name,
    firstname,
    paid,
    subscribed,
    avatar_image,
    subscriptions,
    email_suppression,
    newsletters,
    status: status === undefined ? (paid ? 'paid' : 'free') : status,
  } satisfies FixtureMember;

  return member;
}

type NewsletterOptions = {
  id?: string | undefined;
  uuid?: string | undefined;
  name?: string | undefined;
  description?: string | undefined;
  slug?: string | undefined;
  sender_email?: string | null | undefined;
  subscribe_on_signup?: boolean | undefined;
  visibility?: string | undefined;
  sort_order?: number | undefined;
};

export function getNewsletterData({
  id = `${objectId()}`,
  uuid = `${objectId()}`,
  name = 'Newsletter',
  description = 'Newsletter description',
  slug = 'newsletter',
  sender_email = null,
  subscribe_on_signup = true,
  visibility = 'members',
  sort_order = 0,
}: NewsletterOptions): FixtureNewsletter {
  return {
    id,
    uuid,
    name,
    description,
    slug,
    sender_email,
    subscribe_on_signup,
    visibility,
    sort_order,
  };
}

export function getNewslettersData({
  numOfNewsletters = 3,
}: { numOfNewsletters?: number | undefined } = {}): FixtureNewsletter[] {
  const newsletters = [];
  for (let i = 0; i < numOfNewsletters; i++) {
    newsletters.push(
      getNewsletterData({
        name: `Newsletter ${i + 1}`,
        description: `Newsletter ${i + 1} description`,
      }),
    );
  }
  return newsletters.slice(0, numOfNewsletters);
}

export function getPostsData({
  numOfPosts = 3,
}: { numOfPosts?: number | undefined } = {}): FixturePost[] {
  const posts = [];
  for (let i = 0; i < numOfPosts; i++) {
    posts.push(
      getPostData({
        title: `Post ${i + 1}`,
        slug: `post-${i + 1}`,
      }),
    );
  }
  return posts.slice(0, numOfPosts);
}

type PostOptions = {
  id?: string | undefined;
  title?: string | undefined;
  excerpt?: string | undefined;
  slug?: string | undefined;
  featured?: boolean | undefined;
};

export function getPostData({
  id = `post_${objectId()}`,
  title = 'Post',
  excerpt = 'Post excerpt',
  slug = 'post',
  featured = false,
}: PostOptions = {}): FixturePost {
  return {
    id,
    title,
    excerpt,
    slug,
    featured,
  };
}

/** The first `count` of the three paid tiers `getProductsData` builds. */
type FixturePaidProducts<Count extends 0 | 1 | 2 | 3> = Count extends 0
  ? []
  : Count extends 1
    ? [FixturePaidProduct]
    : Count extends 2
      ? [FixturePaidProduct, FixturePaidProduct]
      : [FixturePaidProduct, FixturePaidProduct, FixturePaidProduct];

/** The first `numOfProducts` paid tiers (three at most), then a free tier. */
export function getProductsData<Count extends 0 | 1 | 2 | 3 = 3>(options?: {
  numOfProducts?: Count | undefined;
}): [...FixturePaidProducts<Count>, FixtureFreeProduct];
export function getProductsData(options?: {
  numOfProducts?: number | undefined;
}): [...FixturePaidProduct[], FixtureFreeProduct];
export function getProductsData({
  numOfProducts = 3,
}: { numOfProducts?: number | undefined } = {}): [...FixturePaidProduct[], FixtureFreeProduct] {
  const products = [
    getProductData({
      name: 'Bronze',
      description: 'Access to all members articles',
      monthlyPrice: getPriceData({
        interval: 'month',
        amount: 700,
      }),
      yearlyPrice: getPriceData({
        interval: 'year',
        amount: 7000,
      }),
      numOfBenefits: 2,
    }),
    getProductData({
      name: 'Silver',
      description: 'Access to all members articles and weekly podcast',
      monthlyPrice: getPriceData({
        interval: 'month',
        amount: 1200,
      }),
      yearlyPrice: getPriceData({
        interval: 'year',
        amount: 12000,
      }),
      numOfBenefits: 3,
    }),
    getProductData({
      name: 'Friends of the Blueprint',
      description:
        'Get access to everything and lock in early adopter pricing for life + listen to my podcast',
      monthlyPrice: getPriceData({
        interval: 'month',
        amount: 18000,
      }),
      yearlyPrice: getPriceData({
        interval: 'year',
        amount: 17000,
      }),
      numOfBenefits: 4,
    }),
  ];
  const paidProducts = products.slice(0, numOfProducts);
  const freeProduct = getFreeProduct({});
  return [...paidProducts, freeProduct];
}

type ProductOptions = {
  type?: Product['type'] | undefined;
  name?: string | undefined;
  description?: string | undefined;
  id?: string | undefined;
  monthlyPrice?: FixturePrice | undefined;
  yearlyPrice?: FixturePrice | undefined;
  numOfBenefits?: number | undefined;
  trialDays?: number | null | undefined;
};

export function getProductData(options: ProductOptions & { type: 'free' }): FixtureFreeTier;
export function getProductData(
  options: ProductOptions & { type?: 'paid' | undefined },
): FixturePaidProduct;
export function getProductData(options: ProductOptions): FixturePaidProduct | FixtureFreeTier;
export function getProductData({
  type = 'paid',
  name = 'Basic',
  description = '',
  id = `product_${objectId()}`,
  monthlyPrice = getPriceData(),
  yearlyPrice = getPriceData({ interval: 'year' }),
  numOfBenefits = 2,
  trialDays = null,
}: ProductOptions): FixtureProductBase & {
  type: Product['type'];
  monthlyPrice: FixturePrice | null;
  yearlyPrice: FixturePrice | null;
} {
  return {
    id,
    name,
    description,
    monthlyPrice: type === 'free' ? null : monthlyPrice,
    yearlyPrice: type === 'free' ? null : yearlyPrice,
    type,
    benefits: getBenefits({ numOfBenefits }),
    trial_days: trialDays,
  };
}

type FreeProductOptions = {
  name?: string | undefined;
  description?: string | undefined;
  id?: string | undefined;
  numOfBenefits?: number | undefined;
};

export function getFreeProduct({
  name = 'Free tier',
  description = 'Free tier description',
  id = `product_${objectId()}`,
  numOfBenefits = 2,
}: FreeProductOptions): FixtureFreeProduct {
  return {
    id,
    name,
    type: 'free',
    description,
    benefits: getBenefits({ numOfBenefits }),
  };
}

export function getBenefits({ numOfBenefits }: { numOfBenefits: number }): FixtureBenefit[] {
  // Generate a unique suffix for benefit names to avoid clashes across test runs
  const uniqueId = objectId();

  const benefits = [
    getBenefitData({ name: `Limited early adopter pricing #${uniqueId.substring(0, 6)}` }),
    getBenefitData({ name: `Latest gear reviews #${uniqueId.substring(6, 12)}` }),
    getBenefitData({ name: `Weekly email newsletter #${uniqueId.substring(12, 18)}` }),
    getBenefitData({ name: `Listen to my podcast #${uniqueId.substring(18)}` }),
  ];
  return benefits.slice(0, numOfBenefits);
}

export function getBenefitData({
  id = `benefit_${objectId()}`,
  name = 'Benefit',
}: {
  id?: string | undefined;
  name?: string | undefined;
}): FixtureBenefit {
  return {
    id,
    name,
  };
}

type PriceOptions = {
  interval?: ProductPrice['interval'] | undefined;
  amount?: number | undefined;
  nickname?: string | undefined;
  description?: string | null | undefined;
  currency?: string | undefined;
  active?: boolean | undefined;
  id?: string | undefined;
};

export function getPriceData({
  interval = 'month',
  amount = interval === 'month' ? 500 : 5000,
  nickname = interval === 'month' ? 'Monthly' : 'Yearly',
  description = null,
  currency = 'usd',
  active = true,
  id = `price_${objectId()}`,
}: PriceOptions = {}): FixturePrice {
  return {
    id,
    active,
    nickname,
    currency,
    amount,
    interval,
    description,
    stripe_price_id: `price_${objectId()}`,
    stripe_product_id: `prod_${objectId()}`,
    type: 'recurring',
  };
}

type SubscriptionTierOption = {
  id?: string | undefined;
  name?: string | undefined;
  expiry_at?: string | Date | null | undefined;
};

type SubscriptionOptions = {
  id?: string | undefined;
  status?: string | undefined;
  currency?: string | undefined;
  interval?: string | undefined;
  amount?: number | undefined;
  nickname?: string | undefined;
  cardLast4?: string | undefined;
  offer?: Partial<ApiOffer> | null | undefined;
  priceId?: string | undefined;
  startDate?: string | undefined;
  currentPeriodEnd?: string | Date | null | undefined;
  cancelAtPeriodEnd?: boolean | undefined;
  trialEndAt?: string | Date | null | undefined;
  nextPayment?: NextPayment | null | undefined;
  tier?: SubscriptionTierOption | null | undefined;
};

/** The option's value when the caller passed one, otherwise the default the builder falls back to. */
type OptionOr<O, K extends keyof SubscriptionOptions, Default> = K extends keyof O
  ? Exclude<O[K], undefined> | (undefined extends O[K] ? Default : never)
  : Default;

/**
 * A subscription as `getSubscriptionData` builds it. `offer`, `tier` and the dates are whatever the
 * caller passed, so the result matches `Subscription` only when those do.
 */
export type FixtureSubscription<O extends SubscriptionOptions = Record<never, never>> = {
  id: string;
  customer: { id: string; name: string; email: string };
  plan: { id: string; nickname: string; amount: number; interval: string; currency: string };
  offer: OptionOr<O, 'offer', FixtureOffer>;
  status: string;
  start_date: string;
  default_payment_card_last4: string;
  cancel_at_period_end: boolean;
  cancellation_reason: null;
  current_period_end: OptionOr<O, 'currentPeriodEnd', string>;
  trial_end_at: OptionOr<O, 'trialEndAt', null>;
  next_payment: OptionOr<O, 'nextPayment', null>;
  tier: OptionOr<O, 'tier', null>;
  price: SubscriptionPrice & { type: 'recurring' };
};

export function getSubscriptionData<O extends SubscriptionOptions = Record<never, never>>(
  options?: O,
): FixtureSubscription<O>;
export function getSubscriptionData({
  id = `sub_${objectId()}`,
  status = 'active',
  currency = 'USD',
  interval = 'year',
  amount = interval === 'month' ? 500 : 5000,
  nickname = interval === 'month' ? 'Monthly' : 'Yearly',
  cardLast4 = '4242',
  offer: localOffer = offer,
  priceId: price_id = `price_${objectId()}`,
  startDate: start_date = '2021-10-05T03:18:30.000Z',
  currentPeriodEnd: current_period_end = '2022-10-05T03:18:30.000Z',
  cancelAtPeriodEnd: cancel_at_period_end = false,
  trialEndAt: trial_end_at = null,
  nextPayment: next_payment = null,
  tier = null,
}: SubscriptionOptions = {}): FixtureSubscription<SubscriptionOptions> {
  return {
    id,
    customer: {
      id: `cus_${objectId()}`,
      name: 'Jamie',
      email: 'jamie@example.com',
    },
    plan: {
      id: `price_${objectId()}`,
      nickname,
      amount,
      interval,
      currency,
    },
    offer: localOffer,
    status,
    start_date,
    default_payment_card_last4: cardLast4,
    cancel_at_period_end,
    cancellation_reason: null,
    current_period_end,
    trial_end_at,
    next_payment,
    tier,
    price: {
      id: `stripe_price_${objectId()}`,
      price_id,
      nickname,
      amount,
      interval,
      type: 'recurring',
      currency,
      product: {
        id: `stripe_prod_${objectId()}`,
        product_id: `prod_${objectId()}`,
      },
    },
  };
}

export function getTestSite(): FixtureSite {
  const products = getProductsData({ numOfProducts: 1 });
  const portalProducts = products.map((p) => p.id);
  const portalPlans: PortalPlan[] = ['free', 'monthly', 'yearly'];
  return getSiteData({
    products,
    portalPlans,
    portalProducts,
  });
}

export const testSite = getTestSite();

export const site = getSiteData({
  products: [getProductData({ numOfBenefits: 2, type: 'free' })],
});

export const offer = getOfferData({
  tierId: site.products[0]?.id,
});

export const member = {
  free: getMemberData({
    status: 'free',
  }),
  paid: getMemberData({
    status: 'paid',
    paid: true,
    subscriptions: [getSubscriptionData()],
  }),
  complimentary: getMemberData({
    status: 'comped',
    paid: true,
    subscriptions: [],
  }),
  complimentaryWithSubscription: getMemberData({
    status: 'comped',
    paid: true,
    subscriptions: [
      getSubscriptionData({
        amount: 0,
      }),
    ],
  }),
  preview: getMemberData({
    status: 'paid',
    paid: true,
    subscriptions: [
      getSubscriptionData({
        amount: 1500,
        startDate: '2019-05-01T11:42:40.000Z',
        currentPeriodEnd: '2021-06-05T11:42:40.000Z',
      }),
    ],
  }),
};
export function generateAccountPlanFixture() {
  const products = getProductsData({ numOfProducts: 3 });
  return {
    site: getSiteData({
      portalProducts: [products[1]],
    }),
    member: member.paid,
  };
}

export function basic() {
  const products = getProductsData();
  const siteData = getSiteData({
    products,
  });
  const defaultMemberPrice = products?.[0].monthlyPrice;
  const memberData = getMemberData({
    paid: true,
    subscriptions: [
      getSubscriptionData({
        priceId: defaultMemberPrice.id,
        amount: defaultMemberPrice.amount,
        currency: defaultMemberPrice.currency,
      }),
    ],
  });
  return {
    site: siteData,
    member: memberData,
  };
}
