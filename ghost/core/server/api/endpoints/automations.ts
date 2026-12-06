import type {
  AddAutomationData,
  EditAutomationData,
} from '../../services/automations/automations-schemas';
import type { Controller, Frame } from '@tryghost/api-framework';
import errors from '@tryghost/errors';
import logging from '@tryghost/logging';
import { automationsService } from '../../services/automations';
import * as automationsApi from '../../services/automations/automations-api';
import { MAX_AUTOMATIONS } from '../../services/automations/constants';
// @ts-expect-error This module lacks type definitions.
import labs from '../../../shared/labs';

type ReadFrame = Frame<{ data: { id: string } }>;
type AddFrame = Frame<{ data: AddAutomationData }>;
type EditFrame = Frame<{
  options: { id: string };
  data: EditAutomationData;
}>;

const assertCanAddAutomations = (): void => {
  if (!labs.isSet('automations')) {
    throw new errors.NotFoundError({ message: 'Creating automations is not enabled.' });
  }
};

const assertNotAddingTooManyAutomations = async (): Promise<void> => {
  // There's a race condition here: publishers COULD create multiple
  // automations if they hammer this endpoint. This is acceptable because
  // this is a soft limit.
  const numberOfAutomations = await automationsApi.getNumberOfAutomations();
  if (numberOfAutomations >= MAX_AUTOMATIONS) {
    throw new errors.HostLimitError({
      code: 'AUTOMATION_LIMIT_REACHED',
      message: `Cannot create more than ${MAX_AUTOMATIONS} automations.`,
    });
  }
};

// A saved automation may now have an active segment trigger, which needs a daily check.
const scheduleNextSegmentEnteredCheck = (): void => {
  automationsService.scheduleNextSegmentEnteredCheck().catch((err: unknown) => {
    logging.error(
      { event: { name: 'automations.segment_entered.schedule_failed' }, err },
      'Failed to schedule the next segment check',
    );
  });
};

export const controller = {
  docName: 'automations',

  browse: {
    headers: {
      cacheInvalidate: false,
    },
    permissions: true,
    async query() {
      if (!labs.isSet('automations')) {
        throw new errors.NotFoundError({
          message: 'Automations are not enabled.',
        });
      }

      return await automationsApi.browse();
    },
  },

  read: {
    headers: {
      cacheInvalidate: false,
    },
    data: ['id'],
    permissions: true,
    async query(frame: ReadFrame) {
      return await automationsApi.read(frame.data.id);
    },
  },

  add: {
    statusCode: 201,
    headers: {
      cacheInvalidate: false,
    },
    permissions: true,
    async query(frame: AddFrame) {
      assertCanAddAutomations();
      await assertNotAddingTooManyAutomations();
      const result = await automationsApi.add(frame.data);
      scheduleNextSegmentEnteredCheck();
      return result;
    },
  },

  edit: {
    headers: {
      cacheInvalidate: false,
    },
    options: ['id'],
    permissions: true,
    async query(frame: EditFrame) {
      const result = await automationsApi.edit(frame.options.id, frame.data);
      scheduleNextSegmentEnteredCheck();
      return result;
    },
  },

  poll: {
    statusCode: 204,
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      docName: 'automations',
      method: 'poll',
    },
    query() {
      automationsApi.requestPoll();
    },
  },

  checkSegments: {
    statusCode: 204,
    headers: {
      cacheInvalidate: false,
    },
    permissions: {
      docName: 'automations',
      method: 'checkSegments',
    },
    async query() {
      await automationsService.requestSegmentEnteredCheck();
    },
  },
} satisfies Controller<{
  browse: Frame;
  read: ReadFrame;
  add: AddFrame;
  edit: EditFrame;
  poll: Frame;
  checkSegments: Frame;
}>;
