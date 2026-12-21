import { cloneElement, isValidElement, type ButtonHTMLAttributes, type ReactElement, type ReactNode, type Ref } from 'react';

export interface IconButtonProps<L extends string = string>
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'aria-label' | 'children'> {
  /** Required non-empty accessible name for screen readers and voice control (WCAG 2.2 SC 4.1.2). */
  label: L extends '' ? never : L;
  /** Decorative icon rendered inside the button; marked aria-hidden="true" automatically. */
  icon: ReactNode;
  /** Mirrors `label` to the native `title` attribute when no explicit `title` is provided (defaults to true). */
  showTooltip?: boolean;
  ref?: Ref<HTMLButtonElement>;
}

/**
 * Icon-only button primitive that enforces a non-empty accessible label at compile time.
 */
export function IconButton<L extends string>({
  label,
  icon,
  showTooltip = true,
  type = 'button',
  title,
  ref,
  ...rest
}: IconButtonProps<L>) {
  const decorativeIcon = isValidElement(icon)
    ? cloneElement(icon as ReactElement<{ 'aria-hidden'?: boolean | 'true' | 'false' }>, { 'aria-hidden': true })
    : <span aria-hidden="true">{icon}</span>;

  return (
    <button
      ref={ref}
      type={type}
      aria-label={label}
      title={showTooltip ? (title ?? label) : title}
      {...rest}
    >
      {decorativeIcon}
    </button>
  );
}
