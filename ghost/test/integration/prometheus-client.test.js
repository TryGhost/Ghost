const assert = require('node:assert/strict');
const configUtils = require('../utils/config-utils');

const providerPath = require.resolve('../../bootstrap/prometheus');

// A copy of the provider apart from the one boot's composition holds, so the
// client these tests build never reaches a later boot in this process.
function freshProvider() {
  delete require.cache[providerPath];
  return require('../../bootstrap/prometheus').providePrometheusClient;
}

describe('Integration: bootstrap Prometheus client', function () {
  let prometheusClient;

  afterEach(function () {
    if (prometheusClient) {
      prometheusClient.stop();
      prometheusClient.client.register.clear();
      prometheusClient = null;
    }
  });

  afterAll(async function () {
    delete require.cache[providerPath];
    await configUtils.restore();
  });

  it('returns null when prometheus:enabled is not set', function () {
    configUtils.set('prometheus:enabled', false);
    assert.equal(freshProvider()(), null);
  });

  it('builds the client from prometheus:pushgateway once enabled and returns it on every later call', function () {
    const pushgateway = {
      enabled: false,
      url: 'http://pushgateway.test:9091',
      jobName: 'ghost-test',
    };
    configUtils.set('prometheus:pushgateway', pushgateway);
    configUtils.set('prometheus:enabled', false);
    const providePrometheusClient = freshProvider();
    assert.equal(providePrometheusClient(), null);

    configUtils.set('prometheus:enabled', true);
    prometheusClient = providePrometheusClient();

    assert.ok(prometheusClient);
    assert.deepEqual(prometheusClient.config, { pushgateway });
    // init() ran: the default metrics are registered.
    assert.ok(
      prometheusClient.client.register.getSingleMetric('ghost_process_cpu_user_seconds_total'),
    );
    assert.equal(providePrometheusClient(), prometheusClient);
  });
});
