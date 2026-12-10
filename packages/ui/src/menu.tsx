import type * as React from 'react';
import * as MenuPrimitive from '@radix-ui/react-dropdown-menu';

import { cn } from './cn';

/** Props for Menu: the trigger, the list's name and alignment, and its items. */
export interface MenuProps {
  /** The element that opens the menu, such as a Button. */
  trigger: React.ReactElement;
  /** The menu's accessible name. */
  label: string;
  /** Which edge of the trigger the list lines up with. Defaults to `start`. */
  align?: 'start' | 'end';
  /** Whether the menu is open. Pass it with `onOpenChange` to control it. */
  open?: boolean;
  /** Whether an uncontrolled menu starts open. */
  defaultOpen?: boolean;
  /** Called with the next open state, for a page whose own keys must stand down meanwhile. */
  onOpenChange?: (open: boolean) => void;
  /** Extra classes for the list, appended after its own. */
  className?: string;
  /** The MenuItem, MenuLabel and MenuSeparator elements. */
  children: React.ReactNode;
}

/**
 * A dropdown menu on Radix DropdownMenu. The trigger opens it with a click,
 * Enter, Space or the down arrow; the arrow keys, Home, End and typeahead move
 * through the items; Enter or Space selects; Escape closes and returns focus to
 * the trigger.
 *
 * @param props - The trigger, label, alignment, open state and items.
 * @returns The trigger, and the menu in a portal while open.
 */
export function Menu({
  trigger,
  label,
  align = 'start',
  className,
  children,
  ...state
}: MenuProps): React.JSX.Element {
  return (
    <MenuPrimitive.Root {...state}>
      <MenuPrimitive.Trigger asChild>{trigger}</MenuPrimitive.Trigger>
      <MenuPrimitive.Portal>
        <MenuPrimitive.Content
          className={cn('wp-menu', className)}
          aria-label={label}
          aria-labelledby={undefined}
          align={align}
          sideOffset={4}
        >
          {children}
        </MenuPrimitive.Content>
      </MenuPrimitive.Portal>
    </MenuPrimitive.Root>
  );
}

/** Props for MenuItem: what it does and how it looks. */
export interface MenuItemProps {
  /** Runs when the item is chosen; the menu then closes. */
  onSelect?: () => void;
  /** Shown but not choosable. */
  disabled?: boolean;
  /** Draws the item in the destructive colour. */
  destructive?: boolean;
  /** The text typeahead matches, when the visible content is not plain text. */
  textValue?: string;
  /** Extra classes, appended after the item's own. */
  className?: string;
  /** The item's content. */
  children: React.ReactNode;
}

/**
 * One action in a Menu, a `role="menuitem"`.
 *
 * @param props - The handler, state and content.
 * @returns The menu item.
 */
export function MenuItem({
  onSelect,
  disabled = false,
  destructive = false,
  textValue,
  className,
  children,
}: MenuItemProps): React.JSX.Element {
  return (
    <MenuPrimitive.Item
      className={cn(
        'wp-menu-item',
        destructive && 'wp-menu-item--destructive',
        className
      )}
      disabled={disabled}
      {...(textValue === undefined ? {} : { textValue })}
      onSelect={() => {
        onSelect?.();
      }}
    >
      {children}
    </MenuPrimitive.Item>
  );
}

/** Props for MenuLabel: the heading text. */
export interface MenuLabelProps {
  /** The heading's content. */
  children: React.ReactNode;
}

/**
 * A heading over a group of items. It is not focusable or choosable.
 *
 * @param props - The heading's content.
 * @returns The label.
 */
export function MenuLabel({ children }: MenuLabelProps): React.JSX.Element {
  return (
    <MenuPrimitive.Label className="wp-menu-label">
      {children}
    </MenuPrimitive.Label>
  );
}

/**
 * A rule between groups of items, a `role="separator"`.
 *
 * @returns The separator.
 */
export function MenuSeparator(): React.JSX.Element {
  return <MenuPrimitive.Separator className="wp-menu-separator" />;
}
