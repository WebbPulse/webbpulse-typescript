import type * as React from 'react';
import * as SwitchPrimitive from '@radix-ui/react-switch';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './cn';

/**
 * The class names for a switch. `size` is `sm`, `md` (the default) or `lg`,
 * each drawn from its own `--wp-switch-*` width, height and thumb tokens.
 */
export const switchVariants = cva('wp-switch', {
  variants: {
    size: {
      sm: 'wp-switch--sm',
      md: '',
      lg: 'wp-switch--lg',
    },
  },
  defaultVariants: {
    size: 'md',
  },
});

/** The sizes Switch takes. */
export type SwitchSize = NonNullable<
  VariantProps<typeof switchVariants>['size']
>;

/**
 * Props for Switch: Radix Switch's props, including `checked`, `defaultChecked`,
 * `onCheckedChange`, `disabled`, `name` and `id`, without `asChild` or children,
 * and a size.
 */
export interface SwitchProps extends Omit<
  React.ComponentProps<typeof SwitchPrimitive.Root>,
  'asChild' | 'children'
> {
  /** The track and thumb size. Defaults to `md`. */
  size?: SwitchSize | undefined;
}

/**
 * An on-off switch on Radix Switch: a button with `role="switch"` and
 * `aria-checked` that toggles on click, Space and Enter. Name it with a Field,
 * a `<label htmlFor>` or `aria-label`. Works controlled, through `checked` and
 * `onCheckedChange`, or uncontrolled, through `defaultChecked`.
 *
 * @param props - The switch's state, handlers, attributes and size.
 * @returns The switch.
 */
export function Switch({
  className,
  size,
  ...props
}: SwitchProps): React.JSX.Element {
  return (
    <SwitchPrimitive.Root
      className={cn(switchVariants({ size }), className)}
      {...props}
    >
      <SwitchPrimitive.Thumb className="wp-switch-thumb" />
    </SwitchPrimitive.Root>
  );
}
