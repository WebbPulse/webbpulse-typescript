import * as React from 'react';

import { cn } from './cn';

/** The attributes Field hands its control so the label, hint and error reach it. */
export interface FieldControlProps {
  /** The control's id, which the label points at. */
  id: string;
  /** The ids of the hint and error, when shown. */
  'aria-describedby': string | undefined;
  /** True while an error is shown. */
  'aria-invalid': boolean;
  /** True when the field is required. */
  'aria-required': boolean | undefined;
}

/** Props for Field: the label, hint and error around a control. */
export interface FieldProps {
  /** The label text. */
  label: React.ReactNode;
  /** A sentence under the control. */
  hint?: React.ReactNode;
  /**
   * The error under the control, shown in place of nothing when set and
   * announced to assistive technology as an alert when it appears.
   */
  error?: React.ReactNode;
  /**
   * Marks the control required through `aria-required` and shows an asterisk
   * beside the label, outside the label element so the control's accessible
   * name stays the label text.
   */
  required?: boolean;
  /** Use this id for the control instead of a generated one. */
  id?: string;
  /** Extra classes for the wrapper, appended after its own. */
  className?: string;
  /** Renders the control, spreading the given attributes onto it. */
  children: (control: FieldControlProps) => React.ReactNode;
}

/** The ids and control attributes one field wires together. */
interface FieldWiring {
  /** The control's id. */
  controlId: string;
  /** The hint's id. */
  hintId: string;
  /** The error's id. */
  errorId: string;
  /** True when a hint is shown. */
  hasHint: boolean;
  /** True when an error is shown. */
  hasError: boolean;
  /** The attributes the control is rendered with. */
  control: FieldControlProps;
}

/**
 * Computes the ids and the control attributes for a field.
 *
 * @param props - The field's id, hint, error and required flag.
 * @returns The ids, what is shown, and the control's attributes.
 */
function useFieldWiring({
  id,
  hint,
  error,
  required,
}: {
  id: string | undefined;
  hint: React.ReactNode;
  error: React.ReactNode;
  required: boolean;
}): FieldWiring {
  const generated = React.useId();
  const controlId = id ?? generated;
  const hintId = `${controlId}-hint`;
  const errorId = `${controlId}-error`;
  const hasHint = hint !== undefined && hint !== null;
  const hasError = error !== undefined && error !== null && error !== false;
  const describedBy = [hasHint && hintId, hasError && errorId]
    .filter((value) => value !== false)
    .join(' ');
  return {
    controlId,
    hintId,
    errorId,
    hasHint,
    hasError,
    control: {
      id: controlId,
      'aria-describedby': describedBy === '' ? undefined : describedBy,
      'aria-invalid': hasError,
      'aria-required': required || undefined,
    },
  };
}

/**
 * A field's label, pointing at its control. When the field is required it is
 * followed by an asterisk hidden from assistive technology, outside the label
 * element so the control's accessible name stays the label text; the control
 * carries `aria-required` instead.
 *
 * @param props - The control's id, the label text, its class and the required flag.
 * @returns The label, with the asterisk when required.
 */
function FieldLabel({
  controlId,
  label,
  className,
  required,
}: {
  controlId: string;
  label: React.ReactNode;
  className: string;
  required: boolean;
}): React.JSX.Element {
  const labelElement = (
    <label className={className} htmlFor={controlId}>
      {label}
    </label>
  );
  if (!required) {
    return labelElement;
  }
  return (
    <div className="wp-field-label">
      {labelElement}
      <span aria-hidden="true" className="wp-label-required">
        *
      </span>
    </div>
  );
}

/**
 * The hint and the error under a field's control.
 *
 * @param props - The field's wiring, hint and error.
 * @returns The hint and error paragraphs that are shown.
 */
function FieldMessages({
  wiring,
  hint,
  error,
}: {
  wiring: FieldWiring;
  hint: React.ReactNode;
  error: React.ReactNode;
}): React.JSX.Element {
  return (
    <>
      {wiring.hasHint && (
        <p id={wiring.hintId} className="wp-field-hint">
          {hint}
        </p>
      )}
      {wiring.hasError && (
        <p id={wiring.errorId} role="alert" className="wp-field-error">
          {error}
        </p>
      )}
    </>
  );
}

/**
 * A label, a control, a hint and an error, wired together: the label points at
 * the control, and the control is described by the hint and the error and marked
 * invalid while the error shows. The error is announced as an alert when it
 * appears. A required field marks its control `aria-required` and shows an
 * asterisk beside the label, outside the label element, so the control's
 * accessible name is the label text alone. Works with Input, Select, Switch,
 * Checkbox and native controls alike; for a Checkbox or Switch on one line with
 * its label, use InlineField.
 *
 * @param props - The label, hint, error and a function that renders the control.
 * @returns The labelled control.
 */
export function Field({
  label,
  hint,
  error,
  required = false,
  id,
  className,
  children,
}: FieldProps): React.JSX.Element {
  const wiring = useFieldWiring({ id, hint, error, required });
  return (
    <div className={cn('wp-field', className)}>
      <FieldLabel
        controlId={wiring.controlId}
        label={label}
        className="wp-label"
        required={required}
      />
      {children(wiring.control)}
      <FieldMessages wiring={wiring} hint={hint} error={error} />
    </div>
  );
}

/**
 * Props for InlineField: the same as Field's. The render function usually
 * returns a Checkbox or a Switch.
 */
export type InlineFieldProps = FieldProps;

/**
 * A Checkbox or Switch on one line with its label, with an optional hint and
 * error underneath. The label points at the control, so the control's
 * accessible name is the label text and clicking the label toggles it; the
 * wiring is otherwise Field's: the hint and error describe the control, the
 * error marks it invalid and is announced as an alert, and `required` sets
 * `aria-required` with an asterisk outside the label element.
 *
 * @param props - The label, hint, error and a function that renders the control.
 * @returns The control and its label on one line.
 */
export function InlineField({
  label,
  hint,
  error,
  required = false,
  id,
  className,
  children,
}: InlineFieldProps): React.JSX.Element {
  const wiring = useFieldWiring({ id, hint, error, required });
  return (
    <div className={cn('wp-field', className)}>
      <div className="wp-inline-field-row">
        {children(wiring.control)}
        <FieldLabel
          controlId={wiring.controlId}
          label={label}
          className="wp-label wp-inline-field-label"
          required={required}
        />
      </div>
      <FieldMessages wiring={wiring} hint={hint} error={error} />
    </div>
  );
}
