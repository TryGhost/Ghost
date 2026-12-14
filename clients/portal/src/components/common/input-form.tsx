import { Component } from 'react';
import type { ChangeEvent, FocusEvent } from 'react';
import InputField from './input-field';
import type { InputFieldProps } from './input-field';

type InputFieldElement = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

// FormInput forwards neither these props nor per-field handlers to InputField.
type FormField = Omit<InputFieldProps, 'id' | 'maxLength' | 'onBlur' | 'onChange' | 'onKeyDown'>;

type InputFormProps = {
  fields: FormField[];
  onChange: (e: ChangeEvent<InputFieldElement>, field: FormField) => void;
  onBlur?: ((e: FocusEvent<InputFieldElement>, field: FormField) => void) | undefined;
  onKeyDown?: InputFieldProps['onKeyDown'];
};

type FormInputProps = Omit<InputFormProps, 'fields'> & {
  field: FormField | null | undefined;
};

const FormInput = ({
  field,
  onChange,
  onBlur = () => {},
  onKeyDown = () => {},
}: FormInputProps) => {
  if (!field) {
    return null;
  }
  return (
    <>
      <InputField
        key={field.name}
        autoComplete={field.autoComplete}
        autoFocus={field.autoFocus}
        describedBy={field.describedBy}
        disabled={field.disabled}
        errorMessage={field.errorMessage}
        hidden={field.hidden}
        hideLabel={field.hideLabel}
        invalid={field.invalid}
        label={field.label}
        name={field.name}
        options={field.options}
        placeholder={field.placeholder}
        readOnly={field.readOnly}
        tabIndex={field.tabIndex}
        type={field.type}
        value={field.value}
        onBlur={(e) => onBlur(e, field)}
        onChange={(e) => onChange(e, field)}
        onKeyDown={onKeyDown}
      />
    </>
  );
};

class InputForm extends Component<InputFormProps, Record<string, never>> {
  constructor(props: InputFormProps) {
    super(props);
    this.state = {};
  }

  override render() {
    const { fields, onChange, onBlur, onKeyDown } = this.props;
    const inputFields = fields.map((field) => {
      return (
        <FormInput
          key={field.name}
          field={field}
          onBlur={onBlur}
          onChange={onChange}
          onKeyDown={onKeyDown}
        />
      );
    });
    return <>{inputFields}</>;
  }
}

export default InputForm;
