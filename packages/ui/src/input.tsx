import type * as React from 'react';

import { cn } from './cn';

/** Props for Input: the native input attributes and a ref. */
export interface InputProps extends React.InputHTMLAttributes<HTMLInputElement> {
  /** A ref to the input element. */
  ref?: React.Ref<HTMLInputElement>;
}

/**
 * A native text input with the shared border, focus ring, disabled look and,
 * under `aria-invalid`, error border. Put it in a Field to label it.
 *
 * @param props - The input's attributes.
 * @returns The input.
 */
export function Input({ className, ...props }: InputProps): React.JSX.Element {
  return <input className={cn('wp-input', className)} {...props} />;
}
