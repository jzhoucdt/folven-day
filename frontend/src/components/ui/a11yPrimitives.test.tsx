// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { Check, Trash2 } from 'lucide-react';
import { afterEach, describe, expect, it } from 'vitest';
import { FormField } from './FormField';
import { IconButton } from './IconButton';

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
});
