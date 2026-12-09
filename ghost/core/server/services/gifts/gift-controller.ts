import errors from '@tryghost/errors';
import { GiftService } from './gift-service';
import { EditDeliveryBodySchema } from './gift-delivery-input-schema';
import type { GiftBuyerService } from './gift-buyer-service';
import { isValidGiftManageKey } from './gift-manage-link';

type Frame = {
  data: {
    token: string;
  };
  options?: {
    context?: {
      member?: {
        id: string;
        status: string;
      } | null;
    };
  };
};

/** The buyer's private delivery details link, from their receipt. */
type ManageFrame = {
  data?: unknown;
  options: { gift_id: string; key: string };
};

export class GiftController {
  private readonly service: GiftService;
  private readonly buyerService: Pick<GiftBuyerService, 'read' | 'editDelivery'> | null;
  private readonly getManageSecret: () => string | null;

  constructor({
    service,
    buyerService = null,
    getManageSecret = () => null,
  }: {
    service: GiftService;
    buyerService?: GiftController['buyerService'];
    getManageSecret?: () => string | null;
  }) {
    this.service = service;
    this.buyerService = buyerService;
    this.getManageSecret = getManageSecret;
  }

  private assertManageKey({ gift_id: id, key }: ManageFrame['options']) {
    // A wrong key reads as a missing gift, so links can't be probed.
    if (!this.buyerService || !isValidGiftManageKey(id, key, this.getManageSecret())) {
      throw new errors.NotFoundError({
        message: 'Gift not found.',
        code: 'GIFT_NOT_FOUND',
      });
    }
    return this.buyerService;
  }

  async getDelivery(frame: ManageFrame) {
    return this.assertManageKey(frame.options).read(frame.options.gift_id);
  }

  async editDelivery(frame: ManageFrame) {
    const buyerService = this.assertManageKey(frame.options);
    const parsed = EditDeliveryBodySchema.safeParse(frame.data);
    if (!parsed.success) {
      const field = parsed.error.issues[0]?.path[2];
      const message =
        field === 'recipient_email'
          ? 'Enter a valid email address'
          : field === 'delivery_date'
            ? 'Choose today or a later date'
            : 'Invalid gift delivery details';
      throw new errors.ValidationError({
        message,
        property: typeof field === 'string' ? field : 'gifts',
      });
    }
    const {
      recipient_email: recipientEmail,
      delivery_date: deliveryDate,
      send_now: sendNow,
    } = parsed.data.gifts[0];
    return buyerService.editDelivery(frame.options.gift_id, {
      ...(recipientEmail !== undefined && { recipientEmail }),
      ...(deliveryDate !== undefined && {
        schedule: { date: deliveryDate, sendNow: sendNow === true },
      }),
    });
  }

  async getRedeemable(frame: Frame) {
    const token = frame.data.token;
    const memberStatus = frame.options?.context?.member?.status ?? null;

    return this.service.getRedeemable({ token, memberStatus });
  }

  async redeem(frame: Frame) {
    const token = frame.data.token;
    const member = frame.options?.context?.member;

    if (!member?.id) {
      throw new errors.UnauthorizedError({
        message: 'Member authentication required.',
      });
    }

    return this.service.redeem({
      token,
      memberId: member.id,
    });
  }
}
