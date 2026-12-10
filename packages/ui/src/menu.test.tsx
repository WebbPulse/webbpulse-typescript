import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import { Button, Menu, MenuItem, MenuLabel, MenuSeparator } from './index';

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => undefined;
});

afterEach(cleanup);

/**
 * Renders a menu with a label, three items (one disabled, one destructive) and a separator.
 *
 * @param handlers - The handlers for the Rename and Delete items and for open changes.
 * @returns Nothing; the menu is rendered into the document.
 */
function renderMenu(handlers: {
  rename?: () => void;
  remove?: () => void;
  onOpenChange?: (open: boolean) => void;
}): void {
  render(
    <Menu
      label="Issue actions"
      align="end"
      className="extra"
      trigger={<Button>Actions</Button>}
      {...(handlers.onOpenChange === undefined
        ? {}
        : { onOpenChange: handlers.onOpenChange })}
    >
      <MenuLabel>Issue</MenuLabel>
      <MenuItem
        {...(handlers.rename === undefined
          ? {}
          : { onSelect: handlers.rename })}
      >
        Rename
      </MenuItem>
      <MenuItem disabled>Move</MenuItem>
      <MenuSeparator />
      <MenuItem
        destructive
        textValue="Delete"
        {...(handlers.remove === undefined
          ? {}
          : { onSelect: handlers.remove })}
      >
        <span>Delete</span>
      </MenuItem>
    </Menu>
  );
}

describe('Menu', () => {
  it('opens from the trigger on click as a named menu with items, a label and a separator', async () => {
    const user = userEvent.setup();
    const onOpenChange = vi.fn();
    renderMenu({ onOpenChange });
    const trigger = screen.getByRole('button', { name: 'Actions' });
    expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
    await user.click(trigger);
    const menu = screen.getByRole('menu', { name: 'Issue actions' });
    expect(menu.className).toBe('wp-menu extra');
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent)
    ).toEqual(['Rename', 'Move', 'Delete']);
    expect(screen.getByRole('separator')).toBeDefined();
    expect(screen.getByText('Issue').className).toBe('wp-menu-label');
    expect(screen.getByRole('menuitem', { name: 'Delete' }).className).toBe(
      'wp-menu-item wp-menu-item--destructive'
    );
  });

  it('opens with Enter, moves with the arrow keys past a disabled item and selects with Enter', async () => {
    const user = userEvent.setup();
    const rename = vi.fn();
    const remove = vi.fn();
    renderMenu({ rename, remove });
    await user.tab();
    await user.keyboard('{Enter}');
    const items = screen.getAllByRole('menuitem');
    expect(document.activeElement).toBe(items[0]);
    expect(items[1]?.getAttribute('aria-disabled')).toBe('true');
    await user.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(items[2]);
    await user.keyboard('{Enter}');
    expect(remove).toHaveBeenCalledTimes(1);
    expect(rename).not.toHaveBeenCalled();
    expect(screen.queryByRole('menu')).toBeNull();
  });

  it('closes on Escape and returns focus to the trigger', async () => {
    const user = userEvent.setup();
    renderMenu({});
    const trigger = screen.getByRole('button', { name: 'Actions' });
    trigger.focus();
    await user.keyboard('{ArrowDown}');
    expect(screen.getByRole('menu')).toBeDefined();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });

  it('selects an item with a click and with typeahead and Enter', async () => {
    const user = userEvent.setup();
    const rename = vi.fn();
    renderMenu({ rename });
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'Rename' }));
    expect(rename).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'Actions' }));
    await user.keyboard('r');
    expect(document.activeElement).toBe(
      screen.getByRole('menuitem', { name: 'Rename' })
    );
    await user.keyboard('{Enter}');
    expect(rename).toHaveBeenCalledTimes(2);
  });

  it('starts open with defaultOpen and ignores selecting an item with no handler', async () => {
    const user = userEvent.setup();
    render(
      <Menu label="More" defaultOpen trigger={<Button>More</Button>}>
        <MenuItem className="extra">Nothing</MenuItem>
      </Menu>
    );
    const item = screen.getByRole('menuitem', { name: 'Nothing' });
    expect(item.className).toBe('wp-menu-item extra');
    await user.click(item);
    expect(screen.queryByRole('menu')).toBeNull();
  });
});
