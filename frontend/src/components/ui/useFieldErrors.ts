import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

export type FieldErrorMap<F extends string, E = string> = Partial<Record<F, E>>;

export interface UseFieldErrorsResult<F extends string, E = string> {
  /** Current per-field validation errors keyed by field name. */
  fieldErrors: FieldErrorMap<F, E>;
  /** Current form-level error not owned by a specific input. */
  formError: E | undefined;
  /** The first invalid field in `fieldErrors`, used to keep at most one live `role="alert"` active. */
  primaryErrorField: F | undefined;
  /** Sets or clears a single field error and clears `formError` when setting a non-empty error. */
  setFieldError: (field: F, error: E | undefined) => void;
  /** Replaces all per-field errors at once and clears `formError`. */
  setFieldErrors: (errors: FieldErrorMap<F, E>) => void;
  /** Sets or clears the form-level error. */
  setFormError: (error: E | undefined) => void;
  /** Clears a single field error (e.g. when its value changes). */
  clearFieldError: (field: F) => void;
  /** Clears all per-field errors and the form-level error. */
  clearAll: () => void;
  /** Returns a ref callback to register a focusable DOM control for `field`. */
  registerField: (field: F) => (element: HTMLElement | null) => void;
  /** Returns true when a DOM control is currently registered for `field`. */
  hasField: (field: F) => boolean;
  /** Moves focus to the first registered invalid control in `order` (or key order). */
  focusFirstError: (errors?: FieldErrorMap<F, E>, order?: readonly F[]) => boolean;
  /**
   * Returns true if `field` should announce via `role="alert"`.
   * Only the primary invalid field is marked as an alert (and only when no `formError` is active)
   * so simultaneous live regions do not cancel each other in NVDA/VoiceOver.
   */
  isAlertField: (field: F) => boolean;
}

function firstErrorKey<F extends string, E>(errors: FieldErrorMap<F, E>): F | undefined {
  for (const key of Object.keys(errors) as F[]) {
    if (errors[key]) return key;
  }
  return undefined;
}

/**
 * Manages per-field and form-level validation errors, field-level clearing on edit,
 * single-alert coordination, and focusing the first invalid control on submit failure.
 */
export function useFieldErrors<F extends string, E = string>(): UseFieldErrorsResult<F, E> {
  const [fieldErrors, setFieldErrorsState] = useState<FieldErrorMap<F, E>>({});
  const [formError, setFormErrorState] = useState<E | undefined>(undefined);
  const controls = useRef(new Map<F, HTMLElement>());
  const refCallbacks = useRef(new Map<F, (element: HTMLElement | null) => void>());
  const pendingFocus = useRef<{ errors: FieldErrorMap<F, E>; order?: readonly F[] } | null>(null);

  const isDisabledControl = (element: HTMLElement): boolean =>
    'disabled' in element && Boolean((element as HTMLInputElement).disabled);

  const tryFocus = useCallback((source: FieldErrorMap<F, E>, order?: readonly F[]): 'focused' | 'disabled' | 'missing' => {
    const keys = order ?? (Object.keys(source) as F[]);
    for (const key of keys) {
      if (!source[key]) continue;
      const element = controls.current.get(key);
      if (element && typeof element.focus === 'function') {
        if (isDisabledControl(element)) return 'disabled';
        element.focus();
        return 'focused';
      }
    }
    return 'missing';
  }, []);

  const setFieldError = useCallback((field: F, error: E | undefined) => {
    setFieldErrorsState((current) => {
      if (!error) {
        if (!(field in current)) return current;
        const next = { ...current };
        delete next[field];
        return next;
      }
      return { ...current, [field]: error };
    });
    if (error) setFormErrorState(undefined);
  }, []);

  const setFieldErrors = useCallback((errors: FieldErrorMap<F, E>) => {
    const cleaned: FieldErrorMap<F, E> = {};
    for (const key of Object.keys(errors) as F[]) {
      const value = errors[key];
      if (value) cleaned[key] = value;
    }
    setFieldErrorsState(cleaned);
    setFormErrorState(undefined);
  }, []);

  const setFormError = useCallback((error: E | undefined) => {
    setFormErrorState(error);
  }, []);

  const clearFieldError = useCallback((field: F) => {
    setFieldErrorsState((current) => {
      if (!(field in current)) return current;
      const next = { ...current };
      delete next[field];
      return next;
    });
  }, []);

  const clearAll = useCallback(() => {
    setFieldErrorsState((current) => (Object.keys(current).length === 0 ? current : {}));
    setFormErrorState(undefined);
  }, []);

  const registerField = useCallback((field: F) => {
    let callback = refCallbacks.current.get(field);
    if (!callback) {
      callback = (element: HTMLElement | null) => {
        if (element) controls.current.set(field, element);
        else controls.current.delete(field);
      };
      refCallbacks.current.set(field, callback);
    }
    return callback;
  }, []);

  const hasField = useCallback((field: F) => controls.current.has(field), []);

  const focusFirstError = useCallback((errors?: FieldErrorMap<F, E>, order?: readonly F[]) => {
    const source = errors ?? fieldErrors;
    const outcome = tryFocus(source, order);
    if (outcome === 'focused') {
      pendingFocus.current = null;
      return true;
    }
    if (outcome === 'disabled') {
      pendingFocus.current = { errors: source, order };
      return false;
    }
    pendingFocus.current = null;
    return false;
  }, [fieldErrors, tryFocus]);

  useEffect(() => {
    const pending = pendingFocus.current;
    if (!pending) return;
    const outcome = tryFocus(pending.errors, pending.order);
    if (outcome !== 'disabled') {
      pendingFocus.current = null;
    }
  });

  const primaryErrorField = useMemo(() => firstErrorKey(fieldErrors), [fieldErrors]);

  const isAlertField = useCallback(
    (field: F) => !formError && primaryErrorField === field,
    [formError, primaryErrorField],
  );

  return {
    fieldErrors,
    formError,
    primaryErrorField,
    setFieldError,
    setFieldErrors,
    setFormError,
    clearFieldError,
    clearAll,
    registerField,
    hasField,
    focusFirstError,
    isAlertField,
  };
}
