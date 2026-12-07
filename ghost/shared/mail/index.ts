import { defineModule } from '#support/module';
import { SenderPolicy } from './sender-policy';
import type { SenderPolicyDependencies } from './sender-policy';

export type {
  EmailAddresses,
  EmailAddressesValidation,
  EmailAddressType,
  SenderPolicy,
  SenderPolicyDependencies as MailDependencies,
} from './sender-policy';

/** The mail module's public interface. */
export interface Mail {
  /** Which sender addresses Ghost's emails may use, read from config and settings at send time. */
  readonly senderPolicy: SenderPolicy;
}

/**
 * Ghost's mail policy. Its public interface holds one `SenderPolicy`, built
 * once from the getters bootstrap passes; starting reads none of them.
 */
export const mail = defineModule<SenderPolicyDependencies, Mail>('Mail', {
  create: (dependencies: SenderPolicyDependencies) => ({
    senderPolicy: new SenderPolicy(dependencies),
  }),
});
