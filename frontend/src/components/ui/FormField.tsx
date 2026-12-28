import { useId, type ReactNode } from 'react';

export interface FormFieldProps<L extends string = string> {
  /** Required non-empty programmatic label for the associated form control (WCAG 2.2 SC 3.3.2 / Technique H44). */
  label: L extends '' ? never : L;
  /** Optional explicit control id; defaults to a unique React `useId()`. */
  id?: string;
  /** Visually hide the label with `sr-only` while preserving programmatic association for compact inputs. */
  srOnly?: boolean;
  /** Class name applied to the `<label>` element when not `srOnly`. */
  labelClassName?: string;
  /** Optional wrapper container class name; when omitted, renders without an extra wrapper element. */
  className?: string;
  /** Render prop receiving the generated `id` to attach to the form control. */
  children: (fieldId: string) => ReactNode;
}

/**
 * `useId`-backed form field helper that pairs a visible or `sr-only` `<label htmlFor={id}>`
 * with its associated input control.
 */
export function FormField<L extends string>({
  label,
  id,
  srOnly = false,
  labelClassName,
  className,
  children,
}: FormFieldProps<L>) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const content = (
    <>
      <label htmlFor={fieldId} className={srOnly ? 'sr-only' : labelClassName}>
        {label}
      </label>
      {children(fieldId)}
    </>
  );

  if (className !== undefined) {
    return <div className={className}>{content}</div>;
  }
  return content;
}
