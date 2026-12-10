import assert from 'node:assert/strict';
import { prometheus } from '../../../../../core/shared/config/schema/prometheus';

describe('prometheus', function () {
  it('accepts no block, as the default config sets none', function () {
    assert.equal(prometheus.parse(undefined), undefined);
  });

  it('accepts every key the client reads, unchanged', function () {
    const block = {
      enabled: true,
      pushgateway: {
        enabled: true,
        url: 'http://127.0.0.1:9091',
        interval: 1000,
        jobName: 'ghost',
      },
    };

    assert.deepEqual(prometheus.parse(block), block);
  });

  it('accepts enabled without a push gateway', function () {
    assert.deepEqual(prometheus.parse({ enabled: true }), { enabled: true });
  });

  it('accepts a quoted interval and leaves it a string', function () {
    for (const interval of ['1000', '1e3']) {
      const block = { pushgateway: { enabled: true, interval } };

      assert.deepEqual(prometheus.parse(block), block);
    }
  });

  it('rejects an interval that is not a number', function () {
    for (const interval of ['soon', '', ' ']) {
      assert.equal(
        prometheus.safeParse({ pushgateway: { enabled: true, interval } }).success,
        false,
        interval,
      );
    }
  });

  it('rejects a non-boolean enabled', function () {
    assert.equal(prometheus.safeParse({ enabled: 'yes' }).success, false);
  });

  it('accepts a push gateway without enabled, which leaves pushing off', function () {
    const block = { pushgateway: { url: 'http://127.0.0.1:9091' } };

    assert.deepEqual(prometheus.parse(block), block);
  });

  it('reports an unknown push gateway key under test', function () {
    const result = prometheus.safeParse({ pushgateway: { enabled: true, intervall: 1000 } });

    assert.equal(result.success, false);
  });
});
