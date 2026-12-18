import assert from 'node:assert/strict';
import { security } from '../../../../../core/shared/config/schema/security';

describe('security', function () {
  const defaults = {
    allowWebhookInternalIPs: false,
    staffDeviceVerification: true,
    embedPreviewUrl: 'https://public.ghostembeds.com/',
  };

  // z.coerce.boolean() would read "false" as true and open internal IPs to webhooks
  it('rejects a quoted boolean rather than coercing it', function () {
    const result = security.safeParse({ ...defaults, allowWebhookInternalIPs: 'false' });

    assert.deepEqual(result.error?.issues[0]?.path, ['allowWebhookInternalIPs']);
  });

  it('reports an unknown key under test', function () {
    const result = security.safeParse({ ...defaults, staffDeviceVerifcation: false });

    assert.equal(result.success, false);
  });
});
