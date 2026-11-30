/**
 * The newsletters a buyer chose when they started a paid signup, as Ghost writes them into the
 * metadata of the Checkout session it creates for them, and as the Stripe webhook reads them back
 * once they've paid. The session is the only thing that carries the choice from one to the other.
 *
 * The choice is a JSON list of newsletter ids, `[{"id":"…"}]`, which takes 34 characters for each
 * newsletter. Stripe refuses a metadata value longer than 500 characters, so the list is written
 * 500 characters at a time: under `newsletters`, then `newsletters_2`, `newsletters_3` and so on.
 * Stripe allows 50 keys on a session, which leaves room for hundreds of newsletters beside the
 * other keys Ghost writes. A choice of up to 14 newsletters fits under `newsletters` alone, written
 * as Ghost wrote every choice before it split them, so the webhook reads a session an older Ghost
 * created the same way.
 */
import { z } from 'zod';

/** The most characters Stripe accepts in one metadata value, counting each Unicode code point. */
const STRIPE_VALUE_LENGTH = 500;

/** The metadata key of the first part of the choice. */
const FIRST_KEY = 'newsletters';

/** The metadata key of the choice's part numbered `part`, counting from 1. */
function keyOf(part: number): string {
  return part === 1 ? FIRST_KEY : `${FIRST_KEY}_${part}`;
}

/** The metadata keys of the choice's parts, and any other numbered `newsletters_` key. */
const PART_KEY = new RegExp(`^${FIRST_KEY}(_[0-9]+)?$`);

/** The newsletters a buyer chose, as Ghost writes them in JSON: a list of newsletter ids. */
const ChosenNewsletters = z.array(z.object({ id: z.string() }));

/**
 * The newsletters a new member signs up to, from the checkout that makes them one:
 *
 * - `absent`: the checkout names none, as when the buyer's signup form offered no choice, so the
 *   member gets the site's default newsletters.
 * - `chosen`: the newsletters the buyer chose, which may be none.
 * - `unreadable`: the checkout names newsletters Ghost can't read, as `given`. The member gets the
 *   site's default newsletters, and Ghost logs what it couldn't read.
 */
const SignupNewsletters = z.discriminatedUnion('state', [
  z.object({ state: z.literal('absent') }),
  z.object({ state: z.literal('chosen'), newsletters: ChosenNewsletters }),
  z.object({ state: z.literal('unreadable'), given: z.string() }),
]);
type SignupNewsletters = z.output<typeof SignupNewsletters>;

/** `text` read as JSON, or undefined when it isn't JSON. */
function fromJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * `text` in parts Stripe accepts as metadata values, each under the key for its place. Empty text
 * has no parts.
 */
function split(text: string): Record<string, string> {
  const characters = Array.from(text);
  const parts: Record<string, string> = {};
  for (let start = 0; start < characters.length; start += STRIPE_VALUE_LENGTH) {
    const part = start / STRIPE_VALUE_LENGTH + 1;
    parts[keyOf(part)] = characters.slice(start, start + STRIPE_VALUE_LENGTH).join('');
  }
  return parts;
}

/** The parts of the text in `metadata`, joined in order up to the first part that's missing. */
function joined(metadata: Record<string, unknown>): string {
  const parts: string[] = [];
  for (let part = 1; ; part++) {
    const value = metadata[keyOf(part)];
    if (typeof value !== 'string') {
      return parts.join('');
    }
    parts.push(value);
  }
}

/**
 * A buyer's choice of newsletters, between the metadata it's written in and what it says (see
 * `SignupNewsletters`). Decoding reads the choice from all of a session's metadata, ignoring every
 * other key. Encoding gives only the keys of the choice, for Ghost to add to the rest of the
 * metadata. A choice Ghost can't read encodes back to the text it was read from.
 */
export const CheckoutNewsletters = z.codec(z.record(z.string(), z.unknown()), SignupNewsletters, {
  decode: (metadata): SignupNewsletters => {
    const given = joined(metadata);
    if (!given) {
      return { state: 'absent' };
    }
    const chosen = ChosenNewsletters.safeParse(fromJson(given));
    return chosen.success
      ? { state: 'chosen', newsletters: chosen.data }
      : { state: 'unreadable', given };
  },
  encode: (newsletters) => {
    switch (newsletters.state) {
      case 'absent':
        return {};
      case 'chosen':
        return split(JSON.stringify(newsletters.newsletters));
      case 'unreadable':
        return split(newsletters.given);
    }
  },
});

/**
 * `metadata`, for a Checkout session Ghost is about to create, with the `newsletters` the buyer
 * chose written into it, or with no choice when they made none, so they get the site's default
 * newsletters. Every key of a choice that `metadata` already had is left out: a buyer's request
 * can't set them, as the webhook would read them as part of the choice.
 */
export function withChosenNewsletters(
  metadata: Record<string, unknown>,
  newsletters: { id: string }[] | undefined,
): Record<string, unknown> {
  const rest = Object.fromEntries(Object.entries(metadata).filter(([key]) => !PART_KEY.test(key)));
  return {
    ...rest,
    ...CheckoutNewsletters.encode(
      newsletters ? { state: 'chosen', newsletters } : { state: 'absent' },
    ),
  };
}
