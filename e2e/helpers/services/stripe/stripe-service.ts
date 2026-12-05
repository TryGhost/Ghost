import baseDebug from '@tryghost/debug';
import {
  type CollectedCheckoutInput,
  buildCollectedCheckoutCompletedEvent,
} from './completed-checkout';
import { FakeStripeServer } from './fake-stripe-server';
import { WebhookClient } from './webhook-client';
import {
  buildCheckoutBranding,
  buildCheckoutSessionCompletedEvent,
  buildCustomer,
  buildDiscount,
  buildDonationCheckoutEvent,
  buildGiftCheckoutCompletedEvent,
  buildInvoicePaymentSucceededEvent,
  buildPaymentMethod,
  buildPrice,
  buildSubscription,
  buildSubscriptionCreatedEvent,
  buildSubscriptionDeletedEvent,
  buildSubscriptionUpdatedEvent,
} from './builders';
import type {
  DonationCheckoutEventType,
  RecordedStripeCheckoutSession,
  StripeCheckoutBranding,
  StripeCoupon,
  StripeCustomer,
  StripeDiscount,
  StripePaymentMethod,
  StripePrice,
  StripeProduct,
  StripeSubscription,
} from './builders';

const debug = baseDebug('e2e:stripe-service');

export interface CreatedPaidMember {
  customer: StripeCustomer;
  subscription: StripeSubscription;
  price: StripePrice;
  paymentMethod: StripePaymentMethod;
}

export class StripeTestService {
  private readonly server: FakeStripeServer;
  private readonly webhookClient: WebhookClient;

  constructor(server: FakeStripeServer, webhookClient: WebhookClient) {
    this.server = server;
    this.webhookClient = webhookClient;
  }

  getProducts(): StripeProduct[] {
    return this.server.getProducts();
  }

  getPrices(): StripePrice[] {
    return this.server.getPrices();
  }

  getCoupons(): StripeCoupon[] {
    return this.server.getCoupons();
  }

  getCustomers(): StripeCustomer[] {
    return this.server.getCustomers();
  }

  getSubscriptions(): StripeSubscription[] {
    return this.server.getSubscriptions();
  }

  getCheckoutSessions(): RecordedStripeCheckoutSession[] {
    return this.server.getCheckoutSessions();
  }

  /** Sets the checkout branding in the Stripe dashboard; anything left out keeps Stripe's default. */
  setCheckoutBranding(branding: Partial<StripeCheckoutBranding>): void {
    this.server.setCheckoutBranding(buildCheckoutBranding(branding));
  }

  /** Makes Stripe report no checkout branding, so Ghost can't read it. */
  hideCheckoutBranding(): void {
    this.server.setCheckoutBranding(null);
  }

  /**
   * Complete the checkout Ghost most recently created, as a member would.
   *
   * `collected` is what the member filled in on the page — answers to the publisher's
   * questions, a delivery address, a tax number. It is checked against the session Ghost
   * actually created, so a test cannot answer a question the checkout never asked.
   */
  async completeLatestSubscriptionCheckout(
    opts: { name?: string; collected?: CollectedCheckoutInput } = {},
  ): Promise<CreatedPaidMember> {
    const session = this.getCheckoutSessions().at(-1);

    if (!session) {
      throw new Error('No recorded Stripe checkout session found');
    }

    return await this.completeSubscriptionCheckout({
      sessionId: session.response.id,
      name: opts.name,
      collected: opts.collected,
    });
  }

  async completeLatestDonationCheckout(
    opts: {
      amount?: number;
      donationMessage?: string;
      email?: string;
      name?: string;
    } = {},
  ): Promise<void> {
    await this.sendLatestDonationCheckoutEvent({
      ...opts,
      eventType: 'checkout.session.completed',
      paymentStatus: 'paid',
    });
  }

  async sendLatestDonationCheckoutEvent(opts: {
    eventType: DonationCheckoutEventType;
    paymentStatus: 'paid' | 'unpaid';
    amount?: number;
    donationMessage?: string;
    email?: string;
    name?: string;
  }): Promise<void> {
    const session = this.getCheckoutSessions()
      .filter((item) => {
        return item.response.mode === 'payment' && item.response.metadata.ghost_donation === 'true';
      })
      .at(-1);

    if (!session) {
      throw new Error('No recorded Stripe checkout session found');
    }

    await this.sendDonationCheckoutEvent({
      sessionId: session.response.id,
      ...opts,
    });
  }

  async completeLatestGiftCheckout(
    opts: {
      email?: string;
      name?: string;
    } = {},
  ): Promise<void> {
    const session = this.getCheckoutSessions()
      .filter((item) => {
        return (
          item.response.mode === 'payment' &&
          (Boolean(item.response.metadata.ghost_gift_id) ||
            item.response.metadata.ghost_gift === 'true')
        );
      })
      .at(-1);

    if (!session) {
      throw new Error('No recorded gift checkout session found');
    }

    const inlinePrice = session.request.line_items?.[0]?.price_data;
    const customer = session.response.customer
      ? (this.getCustomers().find((item) => item.id === session.response.customer) ?? null)
      : null;
    const email = opts.email ?? session.response.customer_email ?? customer?.email;

    if (!inlinePrice || !email) {
      throw new Error(
        `Gift checkout session ${session.response.id} is missing price or customer data`,
      );
    }

    const event = buildGiftCheckoutCompletedEvent({
      amount: inlinePrice.unit_amount,
      currency: inlinePrice.currency,
      customerEmail: email,
      customerId: session.response.customer,
      metadata: session.response.metadata,
      name: opts.name ?? customer?.name ?? 'Test Gift Buyer',
      paymentIntent: `pi_gift_${session.response.id}`,
      sessionId: session.response.id,
    });
    const response = await this.webhookClient.sendWebhook(event);

    if (!response.ok) {
      const body = await response.text();
      throw new Error(
        `checkout.session.completed gift webhook failed (${response.status}): ${body}`,
      );
    }
  }

  async createPaidMemberViaWebhooks(opts: {
    email: string;
    name: string;
  }): Promise<CreatedPaidMember> {
    // Build Stripe objects
    const customer = buildCustomer({ email: opts.email, name: opts.name });
    const price = buildPrice();
    const paymentMethod = buildPaymentMethod({ name: opts.name });
    const subscription = buildSubscription({
      customerId: customer.id,
      price,
      paymentMethod,
    });

    // Add subscription to customer
    customer.subscriptions.data.push(subscription);

    // Seed server so Ghost can look up all objects
    this.server.upsertCustomer(customer);
    this.server.upsertSubscription(subscription);
    this.server.upsertPaymentMethod(paymentMethod);

    debug(
      'Seeded server with customer=%s, subscription=%s, paymentMethod=%s',
      customer.id,
      subscription.id,
      paymentMethod.id,
    );

    await this.sendCheckoutSessionCompletedWebhook(customer.id, subscription.id);
    await this.sendSubscriptionCreatedWebhook(subscription);

    return { customer, subscription, price, paymentMethod };
  }

  /** Seed an incomplete subscription, leaving its creation webhook for the test to deliver. */
  async createIncompleteSubscription(opts: {
    email: string;
    name: string;
    metadata?: Record<string, string>;
  }): Promise<StripeSubscription> {
    const customer = buildCustomer({ email: opts.email, name: opts.name });
    this.server.upsertCustomer(customer);
    // Link the free member before Stripe creates the subscription.
    await this.sendCheckoutSessionCompletedWebhook(customer.id, null);

    const price = buildPrice();
    const paymentMethod = buildPaymentMethod({ name: opts.name });
    const subscription = buildSubscription({
      customerId: customer.id,
      price,
      paymentMethod,
      status: 'incomplete',
    });
    subscription.metadata = opts.metadata ?? {};
    this.server.upsertPrice(price);
    this.server.upsertPaymentMethod(paymentMethod);
    this.server.upsertSubscription(subscription);
    return subscription;
  }

  async updateSubscriptionStatus(opts: {
    subscription: StripeSubscription;
    status: StripeSubscription['status'];
    sendWebhook?: boolean;
  }): Promise<void> {
    const { subscription, status, sendWebhook = true } = opts;
    const previousStatus = subscription.status;
    subscription.status = status;
    this.server.upsertSubscription(subscription);

    // Stripe may change state before Ghost receives any of the queued events.
    if (!sendWebhook) {
      return;
    }

    const event = buildSubscriptionUpdatedEvent({
      subscription,
      previousAttributes: previousStatus === status ? {} : { status: previousStatus },
    });
    const response = await this.webhookClient.sendWebhook(event);
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`customer.subscription.updated webhook failed (${response.status}): ${body}`);
    }
  }

  async cancelSubscription(opts: { subscription: StripeSubscription }): Promise<void> {
    const subscription = opts.subscription;
    subscription.cancel_at_period_end = true;
    subscription.canceled_at = Math.floor(Date.now() / 1000);

    this.server.upsertSubscription(subscription);
    debug('Updated subscription %s with cancel_at_period_end=true', subscription.id);

    const event = buildSubscriptionUpdatedEvent({
      subscription,
      previousAttributes: { cancel_at_period_end: false },
    });
    const response = await this.webhookClient.sendWebhook(event);
    debug('customer.subscription.updated webhook response: %d', response.status);
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`customer.subscription.updated webhook failed (${response.status}): ${body}`);
    }
  }

  async deleteSubscription(opts: { subscription: StripeSubscription }): Promise<void> {
    const subscription = opts.subscription;
    subscription.status = 'canceled';
    subscription.canceled_at = Math.floor(Date.now() / 1000);

    this.server.upsertSubscription(subscription);
    debug('Updated subscription %s with status=canceled', subscription.id);

    const event = buildSubscriptionDeletedEvent({ subscription });
    const response = await this.webhookClient.sendWebhook(event);
    debug('customer.subscription.deleted webhook response: %d', response.status);
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`customer.subscription.deleted webhook failed (${response.status}): ${body}`);
    }
  }

  async sendInvoicePaymentSucceeded(opts: {
    subscription: StripeSubscription;
    amount?: number;
  }): Promise<void> {
    const event = buildInvoicePaymentSucceededEvent({
      subscription: opts.subscription,
      amount: opts.amount,
    });
    const response = await this.webhookClient.sendWebhook(event);
    debug('invoice.payment_succeeded webhook response: %d', response.status);
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`invoice.payment_succeeded webhook failed (${response.status}): ${body}`);
    }
  }

  private async completeSubscriptionCheckout(opts: {
    sessionId: string;
    name?: string;
    collected?: CollectedCheckoutInput;
  }): Promise<CreatedPaidMember> {
    const session = this.getCheckoutSessions().find((item) => item.response.id === opts.sessionId);

    if (!session) {
      throw new Error(`No recorded Stripe checkout session found for ${opts.sessionId}`);
    }

    const priceId = session.request.subscription_data?.items[0]?.plan;
    if (!priceId) {
      throw new Error(`Checkout session ${opts.sessionId} does not include a subscription price`);
    }

    const price = this.getPrices().find((item) => item.id === priceId);
    if (!price) {
      throw new Error(`No recorded Stripe price found for ${priceId}`);
    }

    const customer = this.resolveCheckoutCustomer(session, opts.name);
    const paymentMethod = buildPaymentMethod({ name: opts.name ?? customer.name });
    const discount = this.resolveCheckoutDiscount(session);
    const trialDays = session.request.subscription_data?.trial_period_days;
    const subscription = buildSubscription({
      customerId: customer.id,
      discount,
      price,
      paymentMethod,
      trialDays,
    });

    customer.subscriptions.data.push(subscription);
    session.response.customer = customer.id;

    this.server.upsertCustomer(customer);
    this.server.upsertPaymentMethod(paymentMethod);
    this.server.upsertSubscription(subscription);
    this.server.upsertCheckoutSession(session);

    await this.sendCollectedCheckoutCompletedWebhook(session, customer.id, opts.collected);
    await this.sendSubscriptionCreatedWebhook(subscription);

    return { customer, subscription, price, paymentMethod };
  }

  private async sendDonationCheckoutEvent(opts: {
    eventType: DonationCheckoutEventType;
    paymentStatus: 'paid' | 'unpaid';
    amount?: number;
    donationMessage?: string;
    email?: string;
    name?: string;
    sessionId: string;
  }): Promise<void> {
    const session = this.getCheckoutSessions().find((item) => item.response.id === opts.sessionId);

    if (!session) {
      throw new Error(`No recorded Stripe checkout session found for ${opts.sessionId}`);
    }

    const priceId = session.request.line_items?.[0]?.price;
    if (!priceId) {
      throw new Error(`Checkout session ${opts.sessionId} does not include a one-time price`);
    }

    const price = this.getPrices().find((item) => item.id === priceId);
    if (!price) {
      throw new Error(`No recorded Stripe price found for ${priceId}`);
    }

    const customer = session.response.customer
      ? (this.getCustomers().find((item) => item.id === session.response.customer) ?? null)
      : null;
    const email = opts.email ?? session.response.customer_email ?? customer?.email;
    const name = opts.name ?? customer?.name ?? 'Test User';

    if (!email) {
      throw new Error(`Checkout session ${opts.sessionId} does not include a customer email`);
    }

    const resolvedAmount = opts.amount ?? price.custom_unit_amount?.preset ?? price.unit_amount;

    if (
      typeof resolvedAmount !== 'number' ||
      !Number.isFinite(resolvedAmount) ||
      resolvedAmount <= 0
    ) {
      throw new Error(
        `Checkout session ${opts.sessionId} does not include a valid donation amount`,
      );
    }

    const donationEvent = buildDonationCheckoutEvent({
      eventType: opts.eventType,
      paymentStatus: opts.paymentStatus,
      amount: resolvedAmount,
      currency: price.currency,
      customerId: session.response.customer,
      customerEmail: email,
      donationMessage: opts.donationMessage ?? null,
      metadata: session.response.metadata,
      name,
      sessionId: opts.sessionId,
    });
    const donationResponse = await this.webhookClient.sendWebhook(donationEvent);
    debug('%s donation webhook response: %d', opts.eventType, donationResponse.status);
    if (!donationResponse.ok) {
      const body = await donationResponse.text();
      throw new Error(
        `${opts.eventType} donation webhook failed (${donationResponse.status}): ${body}`,
      );
    }
  }

  private resolveCheckoutCustomer(
    session: RecordedStripeCheckoutSession,
    name?: string,
  ): StripeCustomer {
    const email = session.response.customer_email;
    const existingCustomer = this.getCustomers().find((customer) => {
      return (
        customer.id === session.response.customer || (email ? customer.email === email : false)
      );
    });

    if (existingCustomer) {
      return existingCustomer;
    }

    if (!email) {
      throw new Error(`Checkout session ${session.response.id} does not include a customer email`);
    }

    const customer = buildCustomer({
      id: session.response.customer ?? undefined,
      email,
      name: name ?? 'Test User',
    });

    this.server.upsertCustomer(customer);

    return customer;
  }

  /**
   * The completion for a subscription checkout, built from a real captured session so a
   * test cannot pass against a payload shape Stripe has stopped sending.
   */
  private async sendCollectedCheckoutCompletedWebhook(
    session: RecordedStripeCheckoutSession,
    customerId: string,
    collected?: CollectedCheckoutInput,
  ): Promise<void> {
    const event = buildCollectedCheckoutCompletedEvent({ session, customerId, collected });
    const response = await this.webhookClient.sendWebhook(event);
    debug('checkout.session.completed webhook response: %d', response.status);
    if (!response.ok) {
      const body = await response.text();
      throw new Error(`checkout.session.completed webhook failed (${response.status}): ${body}`);
    }
  }

  private async sendCheckoutSessionCompletedWebhook(
    customerId: string,
    subscriptionId: string | null,
    metadata?: Record<string, string>,
  ): Promise<void> {
    const checkoutEvent = buildCheckoutSessionCompletedEvent({
      customerId,
      subscriptionId,
      metadata,
    });
    const checkoutResponse = await this.webhookClient.sendWebhook(checkoutEvent);
    debug('checkout.session.completed webhook response: %d', checkoutResponse.status);
    if (!checkoutResponse.ok) {
      const body = await checkoutResponse.text();
      throw new Error(
        `checkout.session.completed webhook failed (${checkoutResponse.status}): ${body}`,
      );
    }
  }

  async sendSubscriptionCreatedWebhook(subscription: StripeSubscription): Promise<void> {
    const subscriptionEvent = buildSubscriptionCreatedEvent({ subscription });
    const subscriptionResponse = await this.webhookClient.sendWebhook(subscriptionEvent);
    debug('customer.subscription.created webhook response: %d', subscriptionResponse.status);
    if (!subscriptionResponse.ok) {
      const body = await subscriptionResponse.text();
      throw new Error(
        `customer.subscription.created webhook failed (${subscriptionResponse.status}): ${body}`,
      );
    }
  }

  private resolveCheckoutDiscount(session: RecordedStripeCheckoutSession): StripeDiscount | null {
    const couponId = session.request.discounts?.[0]?.coupon;

    if (!couponId) {
      return null;
    }

    const coupon = this.getCoupons().find((item) => item.id === couponId);

    if (!coupon) {
      throw new Error(`No recorded Stripe coupon found for ${couponId}`);
    }

    return buildDiscount({
      coupon,
    });
  }
}
