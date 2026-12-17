import type * as React from 'react';
import * as CheckboxPrimitive from '@radix-ui/react-checkbox';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './cn';

/**
 * The class names for a checkbox. `size` is `sm`, `md` (the default) or `lg`,
 * each drawn from its own `--wp-checkbox-size-*` token.
 */
export const checkboxVariants = cva('wp-checkbox', {
  variants: {
    size: {
      sm: 'wp-checkbox--sm',
      md: '',
      lg: 'wp-checkbox--lg',
    },
  },
  defaultVariants: {
    size: 'md',
  },
});

/** The sizes Checkbox takes. */
export type CheckboxSize = NonNullable<
  VariantProps<typeof checkboxVariants>['size']
>;

/**
 * Props for Checkbox: Radix Checkbox's props, including `checked` (true, false
 * or `indeterminate`), `defaultChecked`, `onCheckedChange`, `disabled`, `name`
 * and `id`, without `asChild` or children, and a size.
 */
export interface CheckboxProps extends Omit<
  React.ComponentProps<typeof CheckboxPrimitive.Root>,
  'asChild' | 'children'
> {
  /** The box's size. Defaults to `md`. */
  size?: CheckboxSize | undefined;
}

/**
 * A checkbox on Radix Checkbox: a button with `role="checkbox"` and
 * `aria-checked` (`mixed` when indeterminate) that toggles on click and Space.
 * Name it with a Field, a `<label htmlFor>` or `aria-label`. Works controlled,
 * through `checked` and `onCheckedChange`, or uncontrolled, through `defaultChecked`.
 *
 * @param props - The checkbox's state, handlers, attributes and size.
 * @returns The checkbox.
 */
export function Checkbox({
  className,
  size,
  ...props
}: CheckboxProps): React.JSX.Element {
  return (
    <CheckboxPrimitive.Root
      className={cn(checkboxVariants({ size }), className)}
      {...props}
    >
      <CheckboxPrimitive.Indicator className="wp-checkbox-indicator">
        <span aria-hidden="true" className="wp-checkbox-check">
          ✓
        </span>
        <span aria-hidden="true" className="wp-checkbox-dash">
          –
        </span>
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}
