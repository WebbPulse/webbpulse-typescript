import type * as React from 'react';
import * as TooltipPrimitive from '@radix-ui/react-tooltip';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './cn';

/**
 * The class names for a tooltip bubble, by style. `inverted` draws it in the
 * foreground colour; `surface` draws it like a menu, on the surface colour with
 * a border.
 */
export const tooltipVariants = cva('wp-tooltip', {
  variants: {
    variant: {
      inverted: '',
      surface: 'wp-tooltip--surface',
    },
  },
  defaultVariants: {
    variant: 'inverted',
  },
});

/** The styles a Tooltip can take. */
export type TooltipVariant = NonNullable<
  VariantProps<typeof tooltipVariants>['variant']
>;

/** Props for Tooltip: the text and the one control it describes. */
export interface TooltipProps {
  /** The tooltip's text. */
  text: React.ReactNode;
  /** The single focusable element the tooltip belongs to, such as an icon Button. */
  children: React.ReactElement;
  /** Which side of the control the bubble opens on. Defaults to `top`. */
  side?: 'top' | 'right' | 'bottom' | 'left';
  /** How long the pointer rests before the bubble opens, in milliseconds. Defaults to 300. */
  delayDuration?: number;
  /** Whether the tooltip is open. Pass it with `onOpenChange` to control it. */
  open?: boolean;
  /** Whether an uncontrolled tooltip starts open. */
  defaultOpen?: boolean;
  /** Called with the next open state. */
  onOpenChange?: (open: boolean) => void;
  /** How the bubble is drawn. Defaults to `inverted`. */
  variant?: TooltipVariant | undefined;
  /** Extra classes for the bubble, appended after its own. */
  className?: string | undefined;
}

/**
 * A tooltip on Radix Tooltip. It opens when the control is hovered or gains
 * keyboard focus, closes on Escape, blur or pointer leave, and describes the
 * control through a `role="tooltip"` element. It carries its own provider, so
 * it needs no setup.
 *
 * @param props - The text, the control, the side, the open state, the style and extra classes.
 * @returns The control, and the bubble in a portal while open.
 */
export function Tooltip({
  text,
  children,
  side = 'top',
  delayDuration = 300,
  variant,
  className,
  ...state
}: TooltipProps): React.JSX.Element {
  return (
    <TooltipPrimitive.Provider delayDuration={delayDuration}>
      <TooltipPrimitive.Root {...state}>
        <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
        <TooltipPrimitive.Portal>
          <TooltipPrimitive.Content
            className={cn(tooltipVariants({ variant }), className)}
            side={side}
            sideOffset={4}
          >
            {text}
          </TooltipPrimitive.Content>
        </TooltipPrimitive.Portal>
      </TooltipPrimitive.Root>
    </TooltipPrimitive.Provider>
  );
}
