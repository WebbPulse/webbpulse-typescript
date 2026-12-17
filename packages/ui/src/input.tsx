import type * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './cn';

/**
 * The class names for a text control, shared by Input and Textarea so the two
 * match. `multiline` adds the textarea's height and vertical padding, and
 * `size` picks the control height and font size: `sm`, `md` (the default) or
 * `lg`. `styles.css` styles each one.
 */
export const inputVariants = cva('wp-input', {
  variants: {
    multiline: {
      true: 'wp-input--multiline',
      false: '',
    },
    size: {
      sm: 'wp-input--sm',
      md: '',
      lg: 'wp-input--lg',
    },
  },
  defaultVariants: {
    multiline: false,
    size: 'md',
  },
});

/** The control sizes Input and Textarea take. */
export type InputSize = NonNullable<VariantProps<typeof inputVariants>['size']>;

/**
 * Props for Input: the native input attributes, a ref and a size. The native
 * `size` attribute, a width in characters, is replaced by the size variant;
 * set a width through `className` instead.
 */
export interface InputProps extends Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'size'
> {
  /** A ref to the input element. */
  ref?: React.Ref<HTMLInputElement>;
  /** The control height and font size. Defaults to `md`. */
  size?: InputSize | undefined;
}

/**
 * A native text input with the shared border, focus ring, disabled look and,
 * under `aria-invalid`, error border. Put it in a Field to label it.
 *
 * @param props - The input's attributes and size.
 * @returns The input.
 */
export function Input({
  className,
  size,
  ...props
}: InputProps): React.JSX.Element {
  return (
    <input className={cn(inputVariants({ size }), className)} {...props} />
  );
}

/** Props for Textarea: the native textarea attributes, a ref, a size and whether it grows. */
export interface TextareaProps extends React.TextareaHTMLAttributes<HTMLTextAreaElement> {
  /** A ref to the textarea element. */
  ref?: React.Ref<HTMLTextAreaElement>;
  /** The font size, and the height when not multiline. Defaults to `md`. */
  size?: InputSize | undefined;
  /**
   * Draws the multi-line look: a minimum height, vertical padding and a
   * vertical resize handle. Defaults to true; false gives it Input's height.
   */
  multiline?: boolean | undefined;
}

/**
 * A native multi-line text input with the same border, focus ring, disabled
 * look and `aria-invalid` error border as Input, resizable vertically. Put it
 * in a Field to label it.
 *
 * @param props - The textarea's attributes, size and multiline look.
 * @returns The textarea.
 */
export function Textarea({
  className,
  size,
  multiline = true,
  ...props
}: TextareaProps): React.JSX.Element {
  return (
    <textarea
      className={cn(inputVariants({ multiline, size }), className)}
      {...props}
    />
  );
}
