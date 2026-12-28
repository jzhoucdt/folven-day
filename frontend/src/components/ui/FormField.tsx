import { useId, type ReactNode } from 'react';

export interface FormFieldControlProps {
  id: string;
  'aria-invalid'?: true;
  'aria-describedby'?: string;
}

/** Merges one or more whitespace-separated ARIA ID references, deduplicating tokens. */
export function mergeDescribedBy(...ids: Array<string | undefined | null | false>): string | undefined {
  const tokens: string[] = [];
  for (const entry of ids) {
    if (!entry) continue;
    for (const token of entry.split(/\s+/)) {
      if (token && !tokens.includes(token)) tokens.push(token);
    }
  }
  return tokens.length > 0 ? tokens.join(' ') : undefined;
}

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
  /** Inline validation error text associated with the control via `aria-invalid` and `aria-describedby`. */
  error?: string;
  /** Optional explicit error element id; defaults to `${fieldId}-error`. */
  errorId?: string;
  /** Additional `aria-describedby` IDs to merge with the generated error ID when an error is present. */
  describedBy?: string;
  /** Class name applied to the inline error `<p>` element. */
  errorClassName?: string;
  /**
   * Whether the inline error paragraph carries `role="alert"` (defaults to `true`).
   * Set to `false` on secondary invalid fields when multiple fields fail simultaneously
   * so assistive tech live regions do not cancel each other.
   */
  announceError?: boolean;
  /** Render the control inline before its `<label>` (useful for checkboxes and switches). */
  inline?: boolean;
  /** Optional class name for the inline control + label row when `inline` is true. */
  inlineRowClassName?: string;
  /** Optional supplementary content rendered below the control and error message inside the wrapper. */
  footer?: ReactNode;
  /** Render prop receiving the generated `id` and ARIA control props to attach to the form control. */
  children: (fieldId: string, controlProps: FormFieldControlProps) => ReactNode;
}

const defaultErrorClassName = 'text-xs font-normal text-[color:var(--priority-high)]';

/**
 * `useId`-backed form field helper that pairs a visible or `sr-only` `<label htmlFor={id}>`
 * with its associated input control and optional inline error text (WCAG 2.2 SC 3.3.1 / 3.3.2).
 */
export function FormField<L extends string>({
  label,
  id,
  srOnly = false,
  labelClassName,
  className,
  error,
  errorId,
  describedBy,
  errorClassName,
  announceError = true,
  inline = false,
  inlineRowClassName,
  footer,
  children,
}: FormFieldProps<L>) {
  const generatedId = useId();
  const fieldId = id ?? generatedId;
  const hasError = Boolean(error);
  const resolvedErrorId = errorId ?? `${fieldId}-error`;
  const mergedDescribedBy = mergeDescribedBy(describedBy, hasError ? resolvedErrorId : undefined);
  const controlProps: FormFieldControlProps = {
    id: fieldId,
    ...(hasError ? { 'aria-invalid': true as const } : {}),
    ...(mergedDescribedBy ? { 'aria-describedby': mergedDescribedBy } : {}),
  };

  const labelNode = (
    <label htmlFor={fieldId} className={srOnly ? 'sr-only' : labelClassName}>
      {label}
    </label>
  );
  const controlNode = children(fieldId, controlProps);
  const errorNode = hasError ? (
    <p id={resolvedErrorId} role={announceError ? 'alert' : undefined} className={errorClassName ?? defaultErrorClassName}>
      {error}
    </p>
  ) : null;

  const content = (
    <>
      {inline ? (
        <div className={inlineRowClassName ?? 'flex items-start gap-2'}>
          {controlNode}
          {labelNode}
        </div>
      ) : (
        <>
          {labelNode}
          {controlNode}
        </>
      )}
      {errorNode}
      {footer}
    </>
  );

  if (className !== undefined) {
    return <div className={className}>{content}</div>;
  }
  return content;
}
