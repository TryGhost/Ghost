import assert from 'node:assert/strict';
import sinon from 'sinon';
import { registerInInitServices } from '../../../core/register-event-subscribers';
import {
  assertUniqueStaticEventNames,
  coreRoot,
  scanGhostCore,
} from '../../utils/event-inventory-scanner';
import {
  createInitServicesDeps,
  createRegistrationEventBus,
} from '../../utils/register-event-subscribers';

const EVENTS_WITHOUT_SUBSCRIBERS = new Set<string>([]);

// Scanning Core takes over a second, so it is done while the file loads and not inside the
// test, where it would count against the test's timeout.
const { definedEvents } = scanGhostCore(coreRoot);

describe('register-event-subscribers (completeness)', function () {
  afterEach(function () {
    sinon.restore();
  });

  it('accounts for every defined typed event in registration or the explicit no-subscriber list', function () {
    assertUniqueStaticEventNames(definedEvents);
    const definedNames = definedEvents.map((def) => def.name!);
    assert.ok(definedNames.length > 0, 'the scan finds defined typed events');
    assert.ok(definedNames.includes('email.suppressed'));
    assert.ok(definedNames.includes('member.commented'));
    assert.ok(definedNames.includes('member.link_clicked'));

    const { eventBus } = createRegistrationEventBus();
    const registerSpy = sinon.spy(eventBus, 'register');

    registerInInitServices(createInitServicesDeps({ eventBus }).deps);

    const registeredNames = new Set(registerSpy.getCalls().map((call) => call.args[0].name));

    for (const name of definedNames) {
      assert.notEqual(
        registeredNames.has(name),
        EVENTS_WITHOUT_SUBSCRIBERS.has(name),
        `Event "${name}" must be either registered with a subscriber or listed in EVENTS_WITHOUT_SUBSCRIBERS`,
      );
    }

    const definedSet = new Set(definedNames);
    for (const name of EVENTS_WITHOUT_SUBSCRIBERS) {
      assert.ok(
        definedSet.has(name),
        `EVENTS_WITHOUT_SUBSCRIBERS entry "${name}" does not match any defined event`,
      );
    }
  });
});
