// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { Check, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormField, mergeDescribedBy } from './FormField';
import { IconButton } from './IconButton';
import { useFieldErrors } from './useFieldErrors';

afterEach(cleanup);

describe('IconButton', () => {
  it('exposes aria-label, mirrors title by default, and hides decorative icons', () => {
    render(<IconButton label="Delete task" icon={<Trash2 data-testid="trash-icon" />} />);
    const button = screen.getByRole('button', { name: 'Delete task' });
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('title')).toBe('Delete task');
    expect(screen.getByTestId('trash-icon').getAttribute('aria-hidden')).toBe('true');
  });

  it('supports submit type and disabling the tooltip mirror', () => {
    render(<IconButton type="submit" label="Save" showTooltip={false} icon={<Check />} />);
    const button = screen.getByRole('button', { name: 'Save' });
    expect(button.getAttribute('type')).toBe('submit');
    expect(button.getAttribute('title')).toBeNull();
  });

  it('enforces a non-empty label at compile time', () => {
    // @ts-expect-error label is required on IconButton
    const missingLabel = () => <IconButton icon={<Trash2 />} />;
    // @ts-expect-error empty string label is disallowed on IconButton
    const emptyLabel = () => <IconButton label="" icon={<Trash2 />} />;
    expect(typeof missingLabel).toBe('function');
    expect(typeof emptyLabel).toBe('function');
  });
});

describe('FormField', () => {
  it('associates a visible label with its input using useId', () => {
    render(
      <FormField label="Display name" labelClassName="text-xs">
        {(id) => <input id={id} type="text" defaultValue="Avery" />}
      </FormField>,
    );
    const input = screen.getByLabelText('Display name') as HTMLInputElement;
    expect(input.value).toBe('Avery');
    expect(input.id).toBeTruthy();
  });

  it('renders an sr-only label when srOnly is true', () => {
    render(
      <FormField label="Search tasks" srOnly>
        {(id) => <input id={id} type="text" />}
      </FormField>,
    );
    const input = screen.getByLabelText('Search tasks');
    const label = document.querySelector(`label[for="${input.id}"]`);
    expect(label?.classList.contains('sr-only')).toBe(true);
  });

  it('enforces a non-empty label at compile time', () => {
    // @ts-expect-error label is required on FormField
    const missingLabel = () => <FormField>{(id) => <input id={id} />}</FormField>;
    // @ts-expect-error empty string label is disallowed on FormField
    const emptyLabel = () => <FormField label="">{(id) => <input id={id} />}</FormField>;
    expect(typeof missingLabel).toBe('function');
    expect(typeof emptyLabel).toBe('function');
  });

  it('wires aria-invalid, merged aria-describedby, and inline alert text when error is present', () => {
    const { rerender } = render(
      <>
        <p id="hint-id">Helper text</p>
        <FormField label="Email" describedBy="hint-id" error="Enter a valid email">
          {(_id, controlProps) => <input {...controlProps} type="email" />}
        </FormField>
      </>,
    );
    const input = screen.getByLabelText('Email');
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const describedBy = input.getAttribute('aria-describedby') ?? '';
    const tokens = describedBy.split(/\s+/);
    expect(tokens[0]).toBe('hint-id');
    const errorId = tokens[1];
    expect(errorId).toBeTruthy();
    const errorEl = errorId ? document.getElementById(errorId) : null;
    expect(errorEl?.textContent).toBe('Enter a valid email');
    expect(errorEl?.getAttribute('role')).toBe('alert');

    rerender(
      <>
        <p id="hint-id">Helper text</p>
        <FormField label="Email" describedBy="hint-id">
          {(_id, controlProps) => <input {...controlProps} type="email" />}
        </FormField>
      </>,
    );
    expect(input.getAttribute('aria-invalid')).toBeNull();
    expect(input.getAttribute('aria-describedby')).toBe('hint-id');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('supports announceError=false and inline checkbox layout', () => {
    render(
      <FormField label="Accept terms" inline error="Required" announceError={false}>
        {(_id, controlProps) => <input {...controlProps} type="checkbox" />}
      </FormField>,
    );
    const checkbox = screen.getByLabelText('Accept terms');
    expect(checkbox.getAttribute('aria-invalid')).toBe('true');
    const errorId = checkbox.getAttribute('aria-describedby');
    const errorEl = errorId ? document.getElementById(errorId) : null;
    expect(errorEl?.textContent).toBe('Required');
    expect(errorEl?.getAttribute('role')).toBeNull();
  });

  it('deduplicates tokens in mergeDescribedBy', () => {
    expect(mergeDescribedBy('a b', undefined, 'b c', false)).toBe('a b c');
    expect(mergeDescribedBy(undefined, '')).toBeUndefined();
  });
});

function FieldErrorsHarness() {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const errors = useFieldErrors<'name' | 'email'>();

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    const next: Partial<Record<'name' | 'email', string>> = {};
    if (!name.trim()) next.name = 'Name is required';
    if (!email.includes('@')) next.email = 'Email is invalid';
    if (next.name || next.email) {
      errors.setFieldErrors(next);
      errors.focusFirstError(next, ['name', 'email']);
      return;
    }
    errors.clearAll();
  };

  return (
    <form onSubmit={onSubmit}>
      <FormField
        label="Name"
        error={errors.fieldErrors.name}
        announceError={errors.isAlertField('name')}
      >
        {(_id, controlProps) => (
          <input
            {...controlProps}
            ref={errors.registerField('name')}
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              errors.clearFieldError('name');
            }}
          />
        )}
      </FormField>
      <FormField
        label="Email"
        error={errors.fieldErrors.email}
        announceError={errors.isAlertField('email')}
      >
        {(_id, controlProps) => (
          <input
            {...controlProps}
            ref={errors.registerField('email')}
            value={email}
            onChange={(e) => {
              setEmail(e.target.value);
              errors.clearFieldError('email');
            }}
          />
        )}
      </FormField>
      {errors.formError && <p role="alert">{errors.formError}</p>}
      <button type="submit">Submit</button>
      <button type="button" onClick={() => errors.setFormError('Server unavailable')}>
        Trigger form error
      </button>
    </form>
  );
}

describe('useFieldErrors', () => {
  it('focuses the first invalid field, limits role="alert" to one region, and clears errors on change', () => {
    render(<FieldErrorsHarness />);
    const nameInput = screen.getByLabelText('Name');
    const emailInput = screen.getByLabelText('Email');

    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(nameInput.getAttribute('aria-invalid')).toBe('true');
    expect(emailInput.getAttribute('aria-invalid')).toBe('true');
    expect(document.activeElement).toBe(nameInput);
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('Name is required');

    // Editing name clears its error and promotes email to the single alert region
    fireEvent.change(nameInput, { target: { value: 'Avery' } });
    expect(nameInput.getAttribute('aria-invalid')).toBeNull();
    expect(emailInput.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('Email is invalid');

    // Re-submitting focuses email now that name is valid
    fireEvent.click(screen.getByRole('button', { name: 'Submit' }));
    expect(document.activeElement).toBe(emailInput);

    // Setting a form-level error suppresses field-level role="alert" so only one alert is live
    fireEvent.click(screen.getByRole('button', { name: 'Trigger form error' }));
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert').textContent).toBe('Server unavailable');
  });
});
