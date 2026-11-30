import { readFileSync } from 'node:fs';
import { createTemplateLoader } from '../../core/server/services/member-welcome-emails/email-template-files';

export const readTemplate = createTemplateLoader((filename) => readFileSync(filename, 'utf8'));
