import path from 'node:path';
import { IncorrectUsageError } from '@tryghost/errors';

// The renderer composes its own wrapper with the shared email partials. The loader closes over
// this fixed map, so the renderer can read exactly these files and nothing else, and it stays
// synchronous because the renderer registers the partials while it is constructed.
const TEMPLATE_FILES = {
  baseStyles: '../../lib/email-rendering/partials/base-styles.hbs',
  contentStyles: '../../lib/email-rendering/partials/content-styles.hbs',
  cardStyles: '../../lib/email-rendering/partials/card-styles.hbs',
  emailWrapper: '../../lib/email-rendering/partials/email-wrapper.hbs',
  styles: '../email-service/email-templates/partials/styles.hbs',
  wrapper: '../../lib/email-rendering/partials/automated-email-wrapper.hbs',
} as const;

type TemplateName = keyof typeof TEMPLATE_FILES;

export function createTemplateLoader(readFile: (filename: string) => string) {
  return function readTemplate(name: TemplateName): string {
    if (!Object.hasOwn(TEMPLATE_FILES, name)) {
      throw new IncorrectUsageError({
        message: `Unknown member welcome email template: ${String(name)}`,
      });
    }
    return readFile(path.join(__dirname, TEMPLATE_FILES[name]));
  };
}
