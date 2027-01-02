import { cleanup, render, screen } from '@testing-library/react';
import { useState } from 'react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import {
  Button,
  ConfirmDialog,
  Dialog,
  Menu,
  MenuItem,
  MenuSub,
} from './index';

beforeAll(() => {
  Element.prototype.hasPointerCapture = () => false;
  Element.prototype.releasePointerCapture = () => undefined;
});

afterEach(cleanup);

/**
 * A menu whose submenu item opens a controlled confirm dialog.
 *
 * @returns The menu and the confirm dialog.
 */
function SubmenuWithConfirm(): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Menu label="Actions" trigger={<Button>More</Button>}>
        <MenuSub label="Danger">
          <MenuItem
            onSelect={() => {
              setOpen(true);
            }}
          >
            Delete
          </MenuItem>
        </MenuSub>
      </Menu>
      <ConfirmDialog
        open={open}
        onOpenChange={setOpen}
        title="Delete this issue?"
        onConfirm={() => undefined}
      />
    </>
  );
}

/**
 * A menu whose only item opens a controlled dialog.
 *
 * @returns The menu and the dialog.
 */
function MenuWithDialog(): React.JSX.Element {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Menu label="Actions" trigger={<Button>More</Button>}>
        <MenuItem
          onSelect={() => {
            setOpen(true);
          }}
        >
          Share
        </MenuItem>
      </Menu>
      <Dialog open={open} onOpenChange={setOpen} title="Share issue">
        <input aria-label="Link" />
      </Dialog>
    </>
  );
}

describe('a Dialog opened from a Menu', () => {
  it.each(['click', 'keyboard'])(
    'takes focus and returns it to the menu trigger on Escape, opened by %s',
    async (how) => {
      const user = userEvent.setup();
      render(<MenuWithDialog />);
      const trigger = screen.getByRole('button', { name: 'More' });
      if (how === 'click') {
        await user.click(trigger);
        await user.click(screen.getByRole('menuitem', { name: 'Share' }));
      } else {
        trigger.focus();
        await user.keyboard('{Enter}{Enter}');
      }
      const dialog = await screen.findByRole('dialog', { name: 'Share issue' });
      expect(dialog.contains(document.activeElement)).toBe(true);

      await user.keyboard('{Escape}');

      expect(screen.queryByRole('dialog')).toBeNull();
      expect(document.activeElement).toBe(trigger);
      expect(document.body.style.pointerEvents).not.toBe('none');
    }
  );

  it('returns focus past a submenu to the outer trigger from a ConfirmDialog', async () => {
    const user = userEvent.setup();
    render(<SubmenuWithConfirm />);
    const trigger = screen.getByRole('button', { name: 'More' });
    trigger.focus();
    await user.keyboard('{Enter}');
    screen.getByRole('menuitem', { name: 'Danger' }).focus();
    await user.keyboard('{ArrowRight}');
    await screen.findByRole('menuitem', { name: 'Delete' });
    await user.keyboard('{Enter}');
    await screen.findByRole('dialog', { name: 'Delete this issue?' });

    await user.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(trigger);
  });
});
