import * as validator from './validator';
import { t } from './i18n';

type FormField = {
  name: string;
  required?: boolean;
  type?: string;
  value?: unknown;
};

export const formInputError = ({ field }: { field: FormField }) => {
  if (field.required && !field.value) {
    switch (field.name) {
      case 'name':
      case 'buyerName':
        return t(`Enter your name`);

      case 'email':
        return t(`Enter your email address`);

      default:
        return t(`Please enter {fieldName}`, { fieldName: field.name });
    }
  }

  if (field.type === 'email' && !validator.isValidEmail(field.value)) {
    return t(`Invalid email address`);
  }
  return null;
};

export const validateInputForm = ({ fields }: { fields: readonly FormField[] }) => {
  const errors: Record<string, string | null> = {};
  fields.forEach((field) => {
    const name = field.name;
    const fieldError = formInputError({ field });
    errors[name] = fieldError;
  });
  return errors;
};
