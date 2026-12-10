import { z } from 'zod';
import { GIFT_EMAIL_MAX_LENGTH } from './constants';

export const GiftEmailSchema = z.string().trim().email().max(GIFT_EMAIL_MAX_LENGTH);
export const GiftDeliveryDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/);

const EditDeliverySchema = z
  .object({
    recipient_email: GiftEmailSchema.optional(),
    delivery_date: GiftDeliveryDateSchema.optional(),
    send_now: z.boolean().optional(),
  })
  .refine((value) => !value.send_now || value.delivery_date !== undefined, {
    path: ['delivery_date'],
  });

export const EditDeliveryBodySchema = z.object({ gifts: z.tuple([EditDeliverySchema]) });
export type EditDeliveryInput = z.infer<typeof EditDeliverySchema>;
