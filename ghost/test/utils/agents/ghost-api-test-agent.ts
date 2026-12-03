import type Agent from '@tryghost/express-test';
import type { TestAgent as TestAgentType, TestAgentOptions } from './test-agent';

const TestAgent: typeof TestAgentType = require('./test-agent');

/**
 * NOTE: this class is not doing much at the moment. It's rather a placeholder to test
 * any Ghost API specific functionality, like /.well-known. If there is none in the nearest
 * future, it would make sense to remove it alltogether.
 * @constructor
 * @param {Object} app  Ghost express app instance
 * @param {Object} options
 * @param {string} options.apiURL
 * @param {string} options.originURL
 */
class GhostAPITestAgent extends TestAgent {
  constructor(app: Agent.App, options: TestAgentOptions) {
    super(app, options);
  }
}

module.exports = GhostAPITestAgent;
export type { GhostAPITestAgent };
