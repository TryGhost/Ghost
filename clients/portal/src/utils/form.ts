import * as Validator from './validator';
import { t } from './i18n';

type FormField = {
  name: string;
  type?: string | undefined;
  value?: string | null | undefined;
  required?: boolean | undefined;
};

export const FormInputError = ({ field }: { field: FormField }) => {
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

  if (field.type === 'email' && !Validator.isValidEmail(field.value)) {
    return t(`Invalid email address`);
  }
  return null;
};

/**
 * Validate input fields
 * @param {Array} fields
 * @returns {Object} errors
 */
export const ValidateInputForm = ({ fields }: { fields: FormField[] }) => {
  const errors: Record<string, string | null> = {};
  fields.forEach((field) => {
    const name = field.name;
    const fieldError = FormInputError({ field });
    errors[name] = fieldError;
  });
  return errors;
};
