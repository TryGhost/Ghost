import { getDateString } from './date-time';
import { t } from './i18n';
import type { Member, Subscription, SubscriptionPrice } from '../types/member';
import type {
  Notification,
  NotificationMessage,
  NotificationStatus,
  PopupNotification,
} from '../types/notification';
import type { Offer } from '../types/offer';
import type {
  AvailablePrice,
  Benefit,
  FreeProductPlaceholder,
  Newsletter,
  PricedProduct,
  Product,
  ProductPrice,
  Site,
  SitePrice,
} from '../types/site';

type SiteArg = Site | null | undefined;
type SitePick<K extends keyof Site> = Pick<Site, K> | null | undefined;

/** The part of a member that the subscription helpers read. */
type MemberWithSubscriptions<S = Subscription> = {
  paid?: boolean | undefined;
  subscriptions?: S[] | undefined;
};
type MemberArg = MemberWithSubscriptions | null | undefined;

/** What `getMemberSubscription` reads from a subscription. */
type SubscriptionLike = { status: string; price?: unknown; plan?: unknown };

/** A subscription's price as `getPriceFromSubscription` reshapes it. */
export type SubscriptionPriceDetails = SubscriptionPrice & {
  stripe_price_id: string;
  price: number;
  name: string;
  tierId: string | undefined;
  cadence: 'month' | 'year';
  currency_symbol: string;
};

type PriceWithAmount = { amount: number; currency: string };
type ProductWithPrices = {
  monthlyPrice?: PriceWithAmount | null | undefined;
  yearlyPrice?: PriceWithAmount | null | undefined;
};
type WithBothPrices<P extends ProductWithPrices> = P & {
  monthlyPrice: NonNullable<P['monthlyPrice']>;
  yearlyPrice: NonNullable<P['yearlyPrice']>;
};

/** A tier as the Content API's tiers endpoint returns it, before `transformApiTiersData`. */
type ApiTier = Omit<
  Product,
  | 'benefits'
  | 'type'
  | 'currency'
  | 'monthly_price'
  | 'yearly_price'
  | 'monthlyPrice'
  | 'yearlyPrice'
> & {
  benefits?: string[] | null | undefined;
} & (
    | {
        type: 'paid';
        currency: string;
        monthly_price?: number | null | undefined;
        yearly_price?: number | null | undefined;
      }
    | {
        type: 'free';
        currency?: null | undefined;
        monthly_price?: null | undefined;
        yearly_price?: null | undefined;
      }
  );

type SentryEvent = {
  exception?:
    | {
        values?: Array<{ stacktrace?: { frames?: Array<{ filename?: string | undefined }> } }>;
      }
    | undefined;
};

export function removePortalLinkFromUrl() {
  const [path] = window.location.hash.substr(1).split('?');
  const portalLinkRegex = /^\/portal\/?(?:\/(\w+(?:\/\w+)*))?\/?$/;
  const giftRedemptionLinkRegex = /^\/portal\/gift\/redeem\/([^/?#]+)\/?$/;
  const giftManageLinkRegex = /^\/portal\/gift\/manage\/([^/?#]+)\/([^/?#]+)\/?$/;
  const shareLinkRegex = /^\/share\/?$/;
  if (
    path &&
    (portalLinkRegex.test(path) ||
      giftRedemptionLinkRegex.test(path) ||
      giftManageLinkRegex.test(path) ||
      shareLinkRegex.test(path))
  ) {
    window.history.pushState('', document.title, window.location.pathname + window.location.search);
  }
}

export function getPortalLinkPath({ page }: { page: string }) {
  const Links: {
    signin: string;
    signup: string;
    default?: undefined;
    [page: string]: string | undefined;
  } = {
    signin: '#/portal/signin',
    signup: '#/portal/signup',
  };
  if (Object.keys(Links).includes(page)) {
    return Links[page];
  }
  return Links.default;
}

export function getPortalLink({
  page,
  siteUrl,
}: {
  page: string;
  siteUrl?: string | null | undefined;
}) {
  const url =
    siteUrl || `${window.location.protocol}//${window.location.host}${window.location.pathname}`;
  const portalLinkPath = getPortalLinkPath({ page });
  return `${url}${portalLinkPath}`;
}

export function isCookiesDisabled() {
  return !(navigator && navigator.cookieEnabled);
}

export function isSentryEventAllowed({ event: sentryEvent }: { event: SentryEvent }) {
  const frames = sentryEvent?.exception?.values?.[0]?.stacktrace?.frames || [];
  const fileNames = frames.map((frame) => frame.filename).filter((filename) => !!filename);
  const lastFileName = fileNames[fileNames.length - 1] || '';
  return lastFileName.includes('@tryghost/portal');
}

export function getMemberSubscription<S extends SubscriptionLike = Subscription>({
  member = {},
}: {
  member?: MemberWithSubscriptions<S> | null | undefined;
}): S | null | undefined {
  if (isPaidMember({ member })) {
    const subscriptions = member?.subscriptions || [];
    const activeSubscription = subscriptions.find((sub) => {
      return ['active', 'trialing', 'unpaid', 'past_due'].includes(sub.status);
    });
    if (!activeSubscription?.price && activeSubscription?.plan) {
      activeSubscription.price = activeSubscription.plan;
    }
    return activeSubscription;
  }
  return null;
}

export function isComplimentaryMember({ member = {} }: { member?: MemberArg }) {
  if (!member) {
    return false;
  }
  const subscription = getMemberSubscription({ member });
  if (subscription) {
    const { price } = subscription;
    return price && price.amount === 0;
  } else if (!subscription && !!member.paid) {
    return true;
  }
  return false;
}

export function isPaidMember({
  member = {},
}: {
  member?: { paid?: boolean | undefined } | null | undefined;
}) {
  return member && member.paid;
}

export function isGiftMember({
  member = {},
}: {
  member?: { status?: string | undefined } | null | undefined;
}) {
  return member?.status === 'gift';
}

export function getProductCurrency({
  product,
}: {
  product?: Pick<Product, 'monthlyPrice'> | null | undefined;
}) {
  if (!product?.monthlyPrice) {
    return null;
  }
  return product.monthlyPrice.currency;
}

export function getNewsletterFromUuid({
  site,
  uuid,
}: {
  site?: SitePick<'newsletters'>;
  uuid?: string | null | undefined;
}) {
  if (!uuid) {
    return null;
  }

  const newsletters = getSiteNewsletters({ site });
  return newsletters?.find((newsletter) => {
    return (newsletter.uuid = uuid);
  });
}

export function hasNewsletterSendingEnabled({
  site,
}: {
  site?: SitePick<'editor_default_email_recipients'>;
}) {
  return site?.editor_default_email_recipients !== 'disabled';
}

export function getSubscriptionExpiry<
  S extends SubscriptionLike & {
    tier?: { expiry_at?: string | null | undefined } | null | undefined;
  } = Subscription,
>({ member }: { member?: MemberWithSubscriptions<S> | null | undefined }) {
  const subscription = getMemberSubscription({ member });
  if (subscription?.tier?.expiry_at) {
    return getDateString(subscription.tier.expiry_at);
  }
  return '';
}

export function isArchivedTier<
  S extends SubscriptionLike & {
    tier?: { id?: string | undefined } | null | undefined;
  } = Subscription,
>({ member, site }: { member?: MemberWithSubscriptions<S> | null | undefined; site?: SiteArg }) {
  const subscription = getMemberSubscription({ member });
  const tierId = subscription?.tier?.id;

  if (!tierId) {
    return false;
  }

  // Archived tiers are filtered out of site.products
  return !getProductFromId({ site, productId: tierId });
}

export function getUpgradeProducts({ site, member }: { site?: SiteArg; member?: MemberArg }) {
  const activePrice = getMemberActivePrice({ member });
  const activePriceCurrency = activePrice?.currency;
  const availableProducts = getAvailableProducts({ site });
  if (!activePrice?.id) {
    return availableProducts;
  }
  return availableProducts.filter((product) => {
    return isSameCurrency(getProductCurrency({ product }), activePriceCurrency);
  });
}

export function getFilteredPrices<P extends { currency?: string | null | undefined }>({
  prices,
  currency,
}: {
  prices: P[];
  currency?: string | null | undefined;
}) {
  return prices.filter((d) => {
    return isSameCurrency(d.currency || '', currency || '');
  });
}

export function getPriceFromSubscription({
  subscription,
}: {
  subscription?: Partial<Pick<Subscription, 'price' | 'tier'>> | null | undefined;
}): SubscriptionPriceDetails | null {
  if (subscription && subscription.price) {
    return {
      ...subscription.price,
      stripe_price_id: subscription.price.id,
      id: subscription.price.price_id,
      price: subscription.price.amount / 100,
      name: subscription.price.nickname,
      tierId: subscription.tier?.id,
      cadence: subscription.price?.interval === 'month' ? 'month' : 'year',
      currency: subscription.price.currency.toLowerCase(),
      currency_symbol: getCurrencySymbol(subscription.price.currency),
    };
  }
  return null;
}

export function getMemberActivePrice({ member }: { member?: MemberArg }) {
  const subscription = getMemberSubscription({ member });
  return getPriceFromSubscription({ subscription });
}

export function getMemberActiveProduct({
  member,
  site,
}: {
  member?: MemberArg;
  site?: SiteArg;
}): PricedProduct | undefined {
  const subscription = getMemberSubscription({ member });
  const price = getPriceFromSubscription({ subscription });
  const allProducts = getAllProductsForSite({ site });
  return allProducts.find((product) => {
    return product.id === price?.product.product_id;
  });
}

export function isMemberActivePrice({
  priceId,
  site,
  member,
}: {
  priceId?: string | null | undefined;
  site?: SiteArg;
  member?: MemberArg;
}) {
  const activePrice = getMemberActivePrice({ member });
  const productCadence = getProductCadenceFromPrice({ site, priceId });
  if (!productCadence) {
    throw new TypeError('A product cadence is required to check the active price');
  }
  const { tierId, cadence } = productCadence;
  if (activePrice?.tierId === tierId && activePrice?.cadence === cadence) {
    return true;
  }
  return false;
}

export function getSubscriptionFromId({
  member,
  subscriptionId,
}: {
  member?: MemberArg;
  subscriptionId?: string | null | undefined;
}) {
  if (isPaidMember({ member })) {
    const subscriptions = member?.subscriptions || [];
    return subscriptions.find((d) => d.id === subscriptionId);
  }
  return null;
}

export function getMemberTierName({ member }: { member?: MemberArg }) {
  const subscription = getMemberSubscription({ member });

  return subscription?.tier?.name || '';
}

export function hasOnlyFreePlan({
  plans,
  site = {},
}: {
  plans?: SitePrice[] | null | undefined;
  site?: SiteArg;
}) {
  plans = plans || getSitePrices({ site });
  return !plans || plans.length === 0 || (plans.length === 1 && plans[0]?.type === 'free');
}

export function hasPrice({
  site = {},
  plan,
}: {
  site?: SiteArg;
  plan?: string | null | undefined;
}) {
  const prices = getSitePrices({ site });
  if (plan === 'free') {
    return !prices || prices.length === 0 || prices.find((p) => p.type === 'free');
  } else if (plan === 'monthly') {
    return prices && prices.length > 0 && prices.find((p) => p.name === 'Monthly');
  } else if (plan === 'yearly') {
    return prices && prices.length > 0 && prices.find((p) => p.name === 'Yearly');
  } else if (plan) {
    return prices && prices.length > 0 && prices.find((p) => p.id === plan);
  }
  return false;
}

export function getCheckoutSessionDataFromPlanAttribute(site: SiteArg, plan: string) {
  const products = getAvailableProducts({ site });
  const defaultTier = products.find((p) => p.type === 'paid');
  if (plan === 'monthly') {
    return {
      cadence: 'month',
      tierId: defaultTier?.id,
    };
  }
  if (plan === 'yearly') {
    return {
      cadence: 'year',
      tierId: defaultTier?.id,
    };
  }
  return {
    priceId: plan,
  };
}

export function getQueryPrice({
  site = {},
  priceId,
}: {
  site?: SiteArg;
  priceId?: string | null | undefined;
}) {
  const prices = getAvailablePrices({ site });
  if (priceId === 'free') {
    return prices.length === 0 ? true : undefined;
  } else if (prices && prices.length > 0 && priceId === 'monthly') {
    const monthlyByName = prices.find((p) => p.name === 'Monthly');
    const monthlyByInterval = prices.find((p) => p.interval === 'month');
    return monthlyByName || monthlyByInterval;
  } else if (prices && prices.length > 0 && priceId === 'yearly') {
    const yearlyByName = prices.find((p) => p.name === 'Yearly');
    const yearlyByInterval = prices.find((p) => p.interval === 'year');
    return yearlyByName || yearlyByInterval;
  } else if (prices && prices.length > 0 && priceId) {
    return prices.find((p) => p.id === priceId);
  }
  return null;
}

export function capitalize(str: unknown) {
  if (typeof str !== 'string' || !str) {
    return '';
  }
  return str.charAt(0).toUpperCase() + str.slice(1);
}

export function isPaidMembersOnly({ site }: { site?: SitePick<'members_signup_access'> }) {
  return site?.members_signup_access === 'paid';
}

export function isInviteOnly({
  site = {},
}: {
  site?: { members_signup_access?: string | undefined } | null | undefined;
}) {
  return site?.members_signup_access === 'invite';
}

export function hasAvailablePrices({
  site = {},
  pageQuery = '',
}: {
  site?: SiteArg;
  pageQuery?: string | undefined;
}) {
  const prices = getSitePrices({ site, pageQuery });
  return prices.length > 0;
}

export function hasRecommendations({ site }: { site?: SitePick<'recommendations_enabled'> }) {
  return site?.recommendations_enabled === true;
}

export function arePaidMembersEnabled({ site }: { site?: SitePick<'paid_members_enabled'> }) {
  return site?.paid_members_enabled === true;
}

export function isSigninAllowed({ site }: { site?: SitePick<'members_signup_access'> }) {
  return site?.members_signup_access !== 'none';
}

export function isSignupAllowed({ site }: { site?: SiteArg }) {
  const hasSignupAccess =
    site?.members_signup_access === 'all' || site?.members_signup_access === 'paid';
  const hasSignupConfigured = site?.paid_members_enabled || hasOnlyFreePlan({ site });

  return hasSignupAccess && hasSignupConfigured;
}

export function isFreeSignupAllowed({ site }: { site?: SitePick<'members_signup_access'> }) {
  return site?.members_signup_access === 'all';
}

export function hasMultipleProducts({ site }: { site?: SiteArg }) {
  const products = getAvailableProducts({ site });

  if (products?.length > 1) {
    return true;
  }
  return false;
}

export function getRefDomain() {
  const referrerSource = window.location.hostname.replace(/^www\./, '');
  return referrerSource;
}

export function hasCommentsEnabled({ site }: { site?: SitePick<'comments_enabled'> }) {
  return site?.comments_enabled && site?.comments_enabled !== 'off';
}

export function transformApiSiteData({ site }: { site?: SiteArg }): SiteArg {
  try {
    if (!site) {
      return null;
    }

    if (site.tiers) {
      site.products = site.tiers;
    }

    site.products = site.products?.map((product) => {
      return {
        ...product,
        monthlyPrice: product.monthly_price,
        yearlyPrice: product.yearly_price,
      };
    });

    // Map tier visibility to old settings
    if (site.products?.[0]?.visibility) {
      // Map paid tier visibility to portal products
      site.portal_products = site.products
        .filter((p) => {
          return p.visibility !== 'none' && p.type === 'paid';
        })
        .map((p) => p.id);

      // Map free tier visibility to portal plans
      const freeProduct = site.products.find((p) => p.type === 'free');
      if (freeProduct) {
        site.portal_plans = site.portal_plans?.filter((d) => d !== 'free');
        if (freeProduct?.visibility === 'public') {
          site.portal_plans?.push('free');
        }
      }
    }

    return site;
  } catch (error) {
    /* eslint-disable no-console */
    console.warn(`[Portal] Failed to read site data:`, error);
  }
  return undefined;
}

export function getAvailableProducts({ site }: { site?: SiteArg }): PricedProduct[] {
  const {
    portal_products: portalProducts,
    products = [],
    portal_plans: portalPlans = [],
    paid_members_enabled: paidMembersEnabled,
  } = site || {};

  if (!portalPlans.includes('monthly') && !portalPlans.includes('yearly')) {
    return [];
  }

  return products
    .filter((product) => !!product)
    .filter((product) => {
      if (paidMembersEnabled) {
        return true;
      }
      return product.type !== 'paid';
    })
    .filter((product): product is PricedProduct => {
      return !!(product.monthlyPrice && product.yearlyPrice);
    })
    .filter((product) => {
      return !!(
        Object.keys(product.monthlyPrice).length > 0 && Object.keys(product.yearlyPrice).length > 0
      );
    })
    .filter((product) => {
      if (portalProducts) {
        return portalProducts.includes(product.id);
      }
      return true;
    })
    .sort((productA, productB) => {
      return productA?.monthlyPrice?.amount - productB?.monthlyPrice?.amount;
    })
    .map((product) => {
      product.monthlyPrice = {
        ...product.monthlyPrice,
        currency_symbol: getCurrencySymbol(product.monthlyPrice.currency),
      };
      product.yearlyPrice = {
        ...product.yearlyPrice,
        currency_symbol: getCurrencySymbol(product.yearlyPrice.currency),
      };
      return product;
    });
}

export function getFreeProduct({ site }: { site?: SitePick<'products'> }) {
  const { products = [] } = site || {};
  return products.find((product) => product.type === 'free');
}

export function getAllProductsForSite<P extends ProductWithPrices = Product>({
  site,
}: {
  site?:
    | {
        products?: Array<P | null | undefined> | undefined;
        portal_plans?: string[] | undefined;
      }
    | null
    | undefined;
}): WithBothPrices<P>[] {
  const { products = [], portal_plans: portalPlans = [] } = site || {};

  if (!portalPlans.includes('monthly') && !portalPlans.includes('yearly')) {
    return [];
  }

  return products
    .filter((product): product is P => !!product)
    .filter((product): product is WithBothPrices<P> => {
      return !!(product.monthlyPrice && product.yearlyPrice);
    })
    .filter((product) => {
      return !!(
        Object.keys(product.monthlyPrice).length > 0 && Object.keys(product.yearlyPrice).length > 0
      );
    })
    .sort((productA, productB) => {
      return productA?.monthlyPrice?.amount - productB?.monthlyPrice?.amount;
    })
    .map((product) => {
      product.monthlyPrice = {
        ...product.monthlyPrice,
        currency_symbol: getCurrencySymbol(product.monthlyPrice.currency),
      };
      product.yearlyPrice = {
        ...product.yearlyPrice,
        currency_symbol: getCurrencySymbol(product.yearlyPrice.currency),
      };
      return product;
    });
}

export function getSiteProducts({
  site,
  pageQuery,
}: {
  site?: SiteArg;
  pageQuery?: string | undefined;
}) {
  const products: Array<PricedProduct | FreeProductPlaceholder> = getAvailableProducts({ site });
  const showOnlyFree = pageQuery === 'free';
  if (showOnlyFree) {
    return [];
  }
  if (hasFreeProductPrice({ site })) {
    products.unshift({
      id: 'free',
      type: 'free',
    });
  }
  return products;
}

export function hasFreeTrialTier({
  site,
  pageQuery,
}: {
  site?: SiteArg;
  pageQuery?: string | undefined;
}) {
  const tiers = getSiteProducts({ site, pageQuery });
  return tiers.some((tier: { id: string; trial_days?: number | null | undefined }) => {
    return !!tier?.trial_days;
  });
}

export function getFreeProductBenefits({ site }: { site?: SitePick<'products'> }): Benefit[] {
  const freeProduct = getFreeProduct({ site });
  return freeProduct?.benefits || [];
}

export function getFreeTierTitle({ site }: { site?: SitePick<'products'> }) {
  const freeProduct = getFreeProduct({ site });
  return freeProduct?.name || 'Free';
}

export function getFreeTierDescription({ site }: { site?: SitePick<'products'> }) {
  const freeProduct = getFreeProduct({ site });
  return freeProduct?.description;
}

export function freeHasBenefitsOrDescription({ site }: { site?: SitePick<'products'> }) {
  const freeProduct = getFreeProduct({ site });

  if (freeProduct?.description || freeProduct?.benefits?.length) {
    return true;
  }
  return false;
}

export function getProductBenefits({
  product,
}: {
  product?: Pick<Product, 'monthlyPrice' | 'yearlyPrice' | 'benefits'> | null | undefined;
}): { monthly: Benefit[]; yearly: Benefit[] } | undefined {
  if (product?.monthlyPrice && product?.yearlyPrice) {
    const productBenefits = product?.benefits || [];
    const monthlyBenefits = productBenefits;
    const yearlyBenefits = productBenefits;
    return {
      monthly: monthlyBenefits,
      yearly: yearlyBenefits,
    };
  }
  return undefined;
}

export function getProductFromId({
  site,
  productId,
}: {
  site?: SiteArg;
  productId?: string | null | undefined;
}): PricedProduct | undefined {
  const availableProducts = getAllProductsForSite({ site });
  return availableProducts.find((product) => product.id === productId);
}

export function getPricesFromProducts({
  site = null,
  products = null,
}: {
  site?: SiteArg;
  products?: Product[] | null | undefined;
}) {
  if (!site && !products) {
    return [];
  }

  const availableProducts = products || getAvailableProducts({ site });
  const prices = availableProducts.reduce<ProductPrice[]>((accumPrices, product) => {
    if (product.monthlyPrice && product.yearlyPrice) {
      accumPrices.push(product.monthlyPrice);
      accumPrices.push(product.yearlyPrice);
    }
    return accumPrices;
  }, []);
  return prices;
}

export function hasFreeProductPrice({
  site,
}: {
  site?: SitePick<'portal_plans' | 'members_signup_access'>;
}) {
  const { portal_plans: portalPlans = [] } = site || {};

  return isFreeSignupAllowed({ site }) && portalPlans.includes('free');
}

export function getSiteNewsletters<N extends { sort_order: number } = Newsletter>({
  site,
}: {
  site?: { newsletters?: N[] | undefined } | null | undefined;
}) {
  const { newsletters = [] } = site || {};
  newsletters?.sort((a, b) => {
    return a.sort_order - b.sort_order;
  });
  return newsletters;
}

export function hasMultipleNewsletters({ site }: { site?: SitePick<'newsletters'> }) {
  const { newsletters } = site || {};
  return (newsletters?.length ?? 0) > 1;
}

export function isEmailSuppressed({
  member,
}: {
  member?: Pick<Member, 'email_suppression'> | null | undefined;
}) {
  return member?.email_suppression?.suppressed;
}

export function hasOnlyFreeProduct({ site }: { site?: SiteArg }) {
  const products = getSiteProducts({ site });
  return products.length === 1 && hasFreeProductPrice({ site });
}

/** What the free trial helpers read from a subscription. */
type TrialSubscription = {
  offer?: { type?: string | undefined } | null | undefined;
  trial_end_at?: string | null | undefined;
};

export function getSubFreeTrialDaysLeft({
  sub,
}: { sub?: TrialSubscription | null | undefined } = {}) {
  const trialEndAt = sub?.trial_end_at;
  if (!subscriptionHasFreeTrial({ sub }) || !trialEndAt) {
    return 0;
  }
  const today = new Date().setHours(0, 0, 0, 0);
  const freeTrialEnd = new Date(trialEndAt).setHours(0, 0, 0, 0);
  const ONE_DAY = 1000 * 60 * 60 * 24;
  return Math.ceil((freeTrialEnd - today) / ONE_DAY);
}

export function subscriptionHasFreeTrial({
  sub,
}: { sub?: TrialSubscription | null | undefined } = {}) {
  const isTrial = !sub?.offer || sub?.offer?.type === 'trial';
  const isTrialActive = isTrial && sub?.trial_end_at && !isInThePast(new Date(sub?.trial_end_at));

  return isTrialActive;
}

export function isFreeMonthsOffer(
  offer:
    | Partial<Pick<Offer, 'type' | 'amount' | 'duration' | 'redemption_type'>>
    | null
    | undefined,
) {
  return (
    offer?.type === 'percent' &&
    offer?.amount === 100 &&
    offer?.duration === 'repeating' &&
    offer?.redemption_type === 'retention'
  );
}

export function isInThePast(date: Date) {
  return date < new Date();
}

export function getProductFromPrice({
  site,
  priceId,
}: {
  site?: SiteArg;
  priceId?: string | null | undefined;
}): Product | undefined {
  if (priceId === 'free') {
    return getFreeProduct({ site });
  }
  const products = getAllProductsForSite({ site });
  return products.find((product) => {
    return product?.monthlyPrice?.id === priceId || product?.yearlyPrice?.id === priceId;
  });
}

export function getProductCadenceFromPrice({
  site,
  priceId,
}: {
  site?: SiteArg;
  priceId?: string | null | undefined;
}):
  | (Product & { tierId?: never; cadence?: never })
  | { tierId: string | undefined; cadence: 'month' | 'year' }
  | undefined {
  if (priceId === 'free') {
    return getFreeProduct({ site });
  }
  const products = getAllProductsForSite({ site });
  const tier = products.find((product) => {
    return product?.monthlyPrice?.id === priceId || product?.yearlyPrice?.id === priceId;
  });
  let cadence: 'month' | 'year' = 'month';
  if (tier?.yearlyPrice?.id === priceId) {
    cadence = 'year';
  }
  return {
    tierId: tier?.id,
    cadence,
  };
}

export function getAvailablePrices({
  site,
  products = null,
}: {
  site?: SiteArg;
  products?: Product[] | null | undefined;
}): AvailablePrice[] {
  const { portal_plans: portalPlans = [] } = site || {};

  if (!arePaidMembersEnabled({ site })) {
    return [];
  }

  const productPrices = getPricesFromProducts({ site, products });

  return productPrices
    .filter((d) => {
      return !!(d && d.id);
    })
    .map((d) => {
      return {
        ...d,
        price_id: d.id,
        price: d.amount / 100,
        name: d.nickname,
        currency_symbol: getCurrencySymbol(d.currency),
      };
    })
    .filter((price) => {
      return price.amount !== 0 && price.type === 'recurring';
    })
    .filter((price) => {
      if (price.interval === 'month') {
        return portalPlans.includes('monthly');
      }
      if (price.interval === 'year') {
        return portalPlans.includes('yearly');
      }
      return false;
    })
    .sort((a, b) => {
      return a.amount - b.amount;
    })
    .sort((a, b) => {
      if (!a.currency || !b.currency) {
        return 0;
      }
      return a.currency.localeCompare(b.currency, undefined, { ignorePunctuation: true });
    });
}

export function getFreePriceCurrency({ site }: { site?: SiteArg }) {
  const stripePrices = getAvailablePrices({ site });

  const freePriceCurrencyDetail = {
    currency: 'usd',
    currency_symbol: '$',
  };
  const firstPrice = stripePrices[0];
  if (firstPrice) {
    freePriceCurrencyDetail.currency = firstPrice.currency;
    freePriceCurrencyDetail.currency_symbol = firstPrice.currency_symbol;
  }
  return freePriceCurrencyDetail;
}

export function getSitePrices({
  site = {},
  pageQuery = '',
}: { site?: SiteArg; pageQuery?: string | undefined } = {}) {
  const plansData: SitePrice[] = [];

  if (hasFreeProductPrice({ site })) {
    const freePriceCurrencyDetail = getFreePriceCurrency({ site });
    plansData.push({
      id: 'free',
      type: 'free',
      price: 0,
      amount: 0,
      name: getFreeTierTitle({ site }),
      ...freePriceCurrencyDetail,
    });
  }
  const showOnlyFree = pageQuery === 'free' && hasFreeProductPrice({ site });

  if (!showOnlyFree) {
    const stripePrices = getAvailablePrices({ site });
    stripePrices.forEach((price) => {
      plansData.push(price);
    });
  }

  return plansData;
}

export const getMemberEmail = ({
  member,
}: {
  member?: Pick<Member, 'email'> | null | undefined;
}) => {
  if (!member) {
    return '';
  }
  return member.email;
};

export const hasMemberGotEmailSuppression = ({
  member,
}: {
  member?: Pick<Member, 'email_suppression'> | null | undefined;
}) => {
  if (!member) {
    return '';
  }
  return member.email_suppression;
};

export const getFirstpromoterId = ({ site }: { site?: SitePick<'firstpromoter_account'> }) => {
  return site && site.firstpromoter_account;
};

export const getMemberName = ({ member }: { member?: Pick<Member, 'name'> | null | undefined }) => {
  if (!member) {
    return '';
  }
  return member.name;
};

export const getSupportAddress = ({
  site,
}: {
  site?: SitePick<'members_support_address' | 'support_email_address' | 'url'>;
}) => {
  const { members_support_address: oldSupportAddress, support_email_address: supportAddress } =
    site || {};

  // If available, use the calculated setting support_email_address
  if (supportAddress) {
    return supportAddress;
  }

  // Deprecated: use the saved setting members_support_address
  if (typeof oldSupportAddress === 'string' && oldSupportAddress.indexOf('@') < 0) {
    const siteDomain = getSiteDomain({ site });
    const updatedDomain = siteDomain?.replace(/^(www)\.(?=[^/]*\..{2,5})/, '') || '';
    return `${oldSupportAddress}@${updatedDomain}`;
  }

  if (typeof oldSupportAddress === 'string' && oldSupportAddress.split('@').length > 1) {
    const [recipient, domain] = oldSupportAddress.split('@');
    const updatedDomain = domain?.replace(/^(www)\.(?=[^/]*\..{2,5})/, '') || '';
    return `${recipient}@${updatedDomain}`;
  }

  return oldSupportAddress || '';
};

export const getDefaultNewsletterSender = ({
  site,
}: {
  site?:
    | (Pick<Site, 'default_email_address' | 'url'> & {
        newsletters?: Array<Pick<Newsletter, 'sort_order' | 'sender_email'>> | undefined;
      })
    | null
    | undefined;
}) => {
  const { default_email_address: defaultEmailAddress } = site || {};

  // If available, use the calculated setting default_email_address as default
  const defaultAddress = defaultEmailAddress || `noreply@${getSiteDomain({ site })}`;

  const newsletters = getSiteNewsletters({ site });
  const defaultNewsletter = newsletters?.[0];

  if (defaultNewsletter && defaultNewsletter.sender_email) {
    return defaultNewsletter.sender_email;
  } else {
    return defaultAddress;
  }
};

export const getSiteDomain = ({ site }: { site?: SitePick<'url'> }) => {
  if (typeof site?.url !== 'string') {
    throw new TypeError('A site URL is required');
  }
  try {
    return new URL(site.url).origin.replace(/^http(s?):\/\//, '').replace(/\/$/, '');
  } catch (e) {
    return site.url.replace(/^http(s?):\/\//, '').replace(/\/$/, '');
  }
};

export const getCurrencySymbol = (currency: string | null | undefined) => {
  const options: Intl.NumberFormatOptions = { style: 'currency' };
  if (currency !== undefined) {
    options.currency = String(currency);
  }
  return Intl.NumberFormat('en', options)
    .format(0)
    .replace(/[\d\s.]/g, '');
};

export const getStripeAmount = (amount: number) => {
  if (isNaN(amount)) {
    return 0;
  }
  return amount / 100;
};

export const getPriceString = (
  price: Pick<ProductPrice, 'currency' | 'amount' | 'interval'>,
  locale?: string | null | undefined,
) => {
  const symbol = getCurrencySymbol(price.currency);
  const amount = getStripeAmount(price.amount);
  return `${symbol}${formatPrice(amount, locale)}/${price.interval}`;
};

export const formatNumber = (amount: number | null | undefined) => {
  if (amount === undefined || amount === null) {
    return '';
  }
  return amount.toLocaleString();
};

export const formatPrice = (
  amount: number | string | null | undefined,
  locale?: string | null | undefined,
) => {
  if (amount === undefined || amount === null) {
    return '';
  }

  const normalizedAmount = Number(amount);
  if (Number.isNaN(normalizedAmount)) {
    return '';
  }

  const options = Number.isInteger(normalizedAmount)
    ? undefined
    : { minimumFractionDigits: 2, maximumFractionDigits: 2 };

  try {
    return normalizedAmount.toLocaleString(locale || undefined, options);
  } catch {
    // Stored publication locales may not be valid Intl language tags.
    return normalizedAmount.toLocaleString(undefined, options);
  }
};

type PopupNotificationOptions = {
  type: string;
  status: NotificationStatus;
  autoHide: boolean;
  duration?: number | undefined;
  closeable?: boolean | undefined;
  state?:
    | { popupNotification?: Pick<PopupNotification, 'count'> | null | undefined }
    | null
    | undefined;
  message?: string | undefined;
  meta?: PopupNotification['meta'] | undefined;
};

export const createPopupNotification = ({
  type,
  status,
  autoHide,
  duration = 2600,
  closeable,
  state,
  message,
  meta = {},
}: PopupNotificationOptions): PopupNotification => {
  let count = 0;
  if (state && state.popupNotification) {
    count = (state.popupNotification.count || 0) + 1;
  }
  return {
    type,
    status,
    autoHide,
    closeable,
    duration,
    meta,
    message,
    count,
  };
};

type NotificationOptions = {
  type: string;
  status: NotificationStatus;
  autoHide: boolean;
  duration?: number | undefined;
  closeable: boolean;
  state: {
    notificationSequence?: number | undefined;
    notification?: Pick<Notification, 'count'> | null | undefined;
  };
  message: NotificationMessage;
};

export const createNotification = ({
  type,
  status,
  autoHide,
  duration = 2600,
  closeable,
  state,
  message,
}: NotificationOptions): Notification => {
  const previousCount = Number.isInteger(state?.notificationSequence)
    ? state.notificationSequence
    : state?.notification?.count;
  const count =
    typeof previousCount === 'number' && Number.isInteger(previousCount) ? previousCount + 1 : 0;

  return {
    type,
    status,
    autoHide,
    closeable,
    duration,
    message,
    count,
  };
};

export function isSameCurrency(
  currency1: string | null | undefined,
  currency2: string | null | undefined,
) {
  return currency1?.toLowerCase() === currency2?.toLowerCase();
}

export function getPriceIdFromPageQuery({
  site,
  pageQuery,
}: {
  site?: SiteArg;
  pageQuery?: string | undefined;
}) {
  const productMonthlyPriceQueryRegex = /^(?:(\S+?))?\/monthly$/;
  const productYearlyPriceQueryRegex = /^(?:(\S+?))?\/yearly$/;
  const monthlyMatch = (pageQuery || '').match(productMonthlyPriceQueryRegex);
  const yearlyMatch = (pageQuery || '').match(productYearlyPriceQueryRegex);
  if (monthlyMatch) {
    const [, productId] = monthlyMatch;
    const product = getProductFromId({ site, productId });
    return product?.monthlyPrice?.id;
  } else if (yearlyMatch) {
    const [, productId] = yearlyMatch;
    const product = getProductFromId({ site, productId });
    return product?.yearlyPrice?.id;
  }
  return null;
}

export const getOfferOffAmount = ({
  offer,
}: {
  offer: Pick<
    Offer,
    'type' | 'amount' | 'duration' | 'redemption_type' | 'duration_in_months' | 'currency'
  >;
}) => {
  if (isFreeMonthsOffer(offer)) {
    const months = offer.duration_in_months;
    if (months === 1) {
      return t('1 month');
    }

    return t('{months} months', { months });
  } else if (offer.type === 'fixed') {
    return `${getCurrencySymbol(offer.currency)}${formatPrice(Number(offer.amount) / 100)}`;
  } else if (offer.type === 'percent') {
    return `${offer.amount}%`;
  }
  return '';
};

export const getUpdatedOfferPrice = ({
  offer,
  price,
  useFormatted = false,
}: {
  offer: Partial<Pick<Offer, 'type' | 'amount'>> & { currency?: string | null | undefined };
  price: { amount: number; currency: string };
  useFormatted?: boolean | undefined;
}) => {
  const originalAmountInCents = price.amount;
  let updatedAmountInCents = originalAmountInCents;

  if (offer.type === 'fixed' && isSameCurrency(offer.currency, price.currency)) {
    updatedAmountInCents = Math.max(0, originalAmountInCents - Number(offer.amount));
  } else if (offer.type === 'percent') {
    const discountInCents = Math.round(originalAmountInCents * (Number(offer.amount) / 100));
    updatedAmountInCents = Math.max(0, originalAmountInCents - discountInCents);
  }

  const updatedAmount = updatedAmountInCents / 100;

  if (useFormatted) {
    return Intl.NumberFormat('en', { currency: price?.currency, style: 'currency' }).format(
      updatedAmount,
    );
  }

  return updatedAmount;
};

export const isRetentionOffer = ({ offer }: { offer: Pick<Offer, 'redemption_type'> }) => {
  return offer.redemption_type === 'retention';
};

export const isActiveOffer = ({
  site,
  offer,
}: {
  site?: SiteArg;
  offer?: Pick<Offer, 'status' | 'tier' | 'redemption_type'> | null | undefined;
}) => {
  if (offer?.status !== 'active') {
    return false;
  }

  // Null-tier offers are only valid for retention
  if (!offer.tier) {
    return isRetentionOffer({ offer });
  }

  // Check if the corresponding tier has been archived
  const product = getProductFromId({ site, productId: offer.tier.id });
  return !!product;
};

function createMonthlyPrice({
  tier,
  priceId,
}: {
  tier: ApiTier;
  priceId: number;
}): ProductPrice | null {
  if (tier?.monthly_price) {
    return {
      id: `price-${priceId}`,
      active: true,
      type: 'recurring',
      nickname: 'Monthly',
      currency: tier.currency,
      amount: tier.monthly_price,
      interval: 'month',
    };
  }
  return null;
}

function createYearlyPrice({
  tier,
  priceId,
}: {
  tier: ApiTier;
  priceId: number;
}): ProductPrice | null {
  if (tier?.yearly_price) {
    return {
      id: `price-${priceId}`,
      active: true,
      type: 'recurring',
      nickname: 'Yearly',
      currency: tier.currency,
      amount: tier.yearly_price,
      interval: 'year',
    };
  }
  return null;
}

function createBenefits({ tier }: { tier: ApiTier }): Benefit[] | undefined {
  return tier?.benefits?.map((benefit) => {
    return {
      name: benefit,
    };
  });
}

export const transformApiTiersData = ({ tiers }: { tiers: ApiTier[] }) => {
  let priceId = 0;

  return tiers.map((tier) => {
    const monthlyPrice = createMonthlyPrice({ tier, priceId });
    priceId += 1;

    const yearlyPrice = createYearlyPrice({ tier, priceId });
    priceId += 1;

    const benefits = createBenefits({ tier });
    return {
      ...tier,
      benefits,
      monthly_price: monthlyPrice,
      yearly_price: yearlyPrice,
    };
  });
};

/**
 * Returns the member attribution URL history, which is stored in sessionStorage, if there is any.
 * @warning If you make changes here, please also update the one in signup-form!
 */
export function getUrlHistory(): unknown[] | undefined {
  const STORAGE_KEY = 'ghost-history';

  try {
    const historyString = sessionStorage.getItem(STORAGE_KEY);
    if (historyString) {
      const parsed: unknown = JSON.parse(historyString);

      if (Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (error) {
    // Failed to access sessionStorage or something related to that.
    // Log a warning, as this shouldn't happen on a modern browser.

    console.warn(`[Portal] Failed to load member URL history:`, error);
  }
  return undefined;
}

export function addMonths(
  date: string | number | Date | null | undefined,
  numberOfMonths: number | null = 1,
) {
  const originalDate = new Date(date === null ? 0 : (date ?? NaN));

  if (isNaN(originalDate.getTime())) {
    return null;
  }

  if (numberOfMonths === null || !Number.isInteger(numberOfMonths) || numberOfMonths < 1) {
    return originalDate;
  }

  const originalDay = originalDate.getUTCDate();
  const originalHours = originalDate.getUTCHours();
  const originalMinutes = originalDate.getUTCMinutes();
  const originalSeconds = originalDate.getUTCSeconds();
  const originalMilliseconds = originalDate.getUTCMilliseconds();
  let targetMonth = originalDate.getUTCMonth() + numberOfMonths;
  const targetYear = originalDate.getUTCFullYear() + Math.floor(targetMonth / 12);
  targetMonth = targetMonth % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();

  return new Date(
    Date.UTC(
      targetYear,
      targetMonth,
      Math.min(originalDay, daysInTargetMonth),
      originalHours,
      originalMinutes,
      originalSeconds,
      originalMilliseconds,
    ),
  );
}

// Check if member is a recent member, i.e. created in last 24 hours
export function isRecentMember({
  member,
}: {
  member?: Pick<Member, 'created_at'> | null | undefined;
}) {
  if (!member?.created_at) {
    return false;
  }

  const now = new Date();
  const created = new Date(member.created_at);
  const diff = now.getTime() - created.getTime();
  const diffHours = Math.round(diff / (1000 * 60 * 60));

  return diffHours < 24;
}

export function getActiveInterval({
  portalPlans,
  portalDefaultPlan,
  selectedInterval,
}: {
  portalPlans: string[] | undefined;
  portalDefaultPlan?: string | null | undefined;
  selectedInterval?: string | null | undefined;
}): 'month' | 'year' | undefined {
  if (!portalPlans) {
    throw new TypeError(`Cannot read properties of ${portalPlans} (reading 'includes')`);
  }
  if (selectedInterval === 'month' && portalPlans.includes('monthly')) {
    return 'month';
  }

  if (selectedInterval === 'year' && portalPlans.includes('yearly')) {
    return 'year';
  }

  if (portalDefaultPlan) {
    if (portalDefaultPlan === 'monthly' && portalPlans.includes('monthly')) {
      return 'month';
    }
  }

  if (portalPlans.includes('yearly')) {
    return 'year';
  }

  if (portalPlans.includes('monthly')) {
    return 'month';
  }

  return undefined;
}

// Translate cadence to human readable string
export function translateCadence(cadence: string | null | undefined) {
  if (cadence === 'month') {
    return t('month');
  } else if (cadence === 'year') {
    return t('year');
  }
  return cadence;
}
