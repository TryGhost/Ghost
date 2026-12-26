import { readFileSync } from 'node:fs';
import { createTemplateLoader } from '../../core/server/lib/email-rendering/automated-email-templates';

export const readTemplate = createTemplateLoader((filename) => readFileSync(filename, 'utf8'));
