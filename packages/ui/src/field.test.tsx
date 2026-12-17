import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { Checkbox, Field, InlineField, Input, Switch } from './index';

afterEach(cleanup);

describe('Field', () => {
  it('labels its control and leaves it undescribed and valid with no hint or error', () => {
    render(<Field label="Name">{(control) => <Input {...control} />}</Field>);
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(input.hasAttribute('aria-describedby')).toBe(false);
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(input.hasAttribute('aria-required')).toBe(false);
  });

  it('describes the control by its hint and error and marks it invalid', () => {
    render(
      <Field label="Slug" hint="Lowercase letters only." error="Already taken.">
        {(control) => <Input {...control} />}
      </Field>
    );
    const input = screen.getByRole('textbox', { name: 'Slug' });
    expect(input.getAttribute('aria-invalid')).toBe('true');
    const described = (input.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual(['Lowercase letters only.', 'Already taken.']);
  });

  it('announces the error as an alert', () => {
    render(
      <Field label="Slug" error="Already taken.">
        {(control) => <Input {...control} />}
      </Field>
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toBe('Already taken.');
    expect(
      screen
        .getByRole('textbox', { name: 'Slug' })
        .getAttribute('aria-describedby')
    ).toBe(alert.id);
  });

  it('shows no alert without an error', () => {
    render(
      <Field label="Slug" hint="Lowercase letters only.">
        {(control) => <Input {...control} />}
      </Field>
    );
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('describes the control by the hint alone when there is no error', () => {
    render(
      <Field label="Slug" hint="Lowercase letters only." error={null}>
        {(control) => <Input {...control} />}
      </Field>
    );
    const input = screen.getByRole('textbox');
    expect(input.getAttribute('aria-invalid')).toBe('false');
    expect(
      document.getElementById(input.getAttribute('aria-describedby') ?? '')
        ?.textContent
    ).toBe('Lowercase letters only.');
  });

  it('marks a required control and keeps a given id', () => {
    render(
      <Field label="Email" required id="email" className="extra">
        {(control) => <Input type="email" {...control} />}
      </Field>
    );
    const input = screen.getByRole('textbox', { name: 'Email' });
    expect(input.id).toBe('email');
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(input.parentElement?.className).toBe('wp-field extra');
  });

  it('keeps the required asterisk out of the accessible name and the label text', () => {
    render(
      <Field label="Name" required>
        {(control) => <Input {...control} />}
      </Field>
    );
    const input = screen.getByRole('textbox', { name: 'Name' });
    expect(screen.getByLabelText('Name')).toBe(input);
    expect(input.getAttribute('aria-required')).toBe('true');
    expect(screen.getByText('*').getAttribute('aria-hidden')).toBe('true');
  });

  it("renders the label as the wrapper's first child when not required", () => {
    render(<Field label="Name">{(control) => <Input {...control} />}</Field>);
    expect(screen.getByText('Name').parentElement?.className).toBe('wp-field');
    expect(screen.queryByText('*')).toBeNull();
  });

  it('labels a Switch so clicking the label toggles it', async () => {
    const user = userEvent.setup();
    render(
      <Field label="Enabled">{(control) => <Switch {...control} />}</Field>
    );
    await user.click(screen.getByText('Enabled'));
    expect(
      screen
        .getByRole('switch', { name: 'Enabled' })
        .getAttribute('aria-checked')
    ).toBe('true');
  });
});

describe('InlineField', () => {
  it('names a Checkbox by its label and toggles it when the label is clicked', async () => {
    const user = userEvent.setup();
    render(
      <InlineField label="Accept terms">
        {(control) => <Checkbox {...control} />}
      </InlineField>
    );
    const checkbox = screen.getByRole('checkbox', { name: 'Accept terms' });
    expect(screen.getByLabelText('Accept terms')).toBe(checkbox);
    await user.click(screen.getByText('Accept terms'));
    expect(checkbox.getAttribute('aria-checked')).toBe('true');
    await user.click(screen.getByText('Accept terms'));
    expect(checkbox.getAttribute('aria-checked')).toBe('false');
  });

  it('puts the control and its label on one row', () => {
    render(
      <InlineField label="Notify me" className="extra">
        {(control) => <Switch {...control} />}
      </InlineField>
    );
    const control = screen.getByRole('switch', { name: 'Notify me' });
    const row = control.parentElement;
    expect(row?.className).toBe('wp-inline-field-row');
    expect(row?.parentElement?.className).toBe('wp-field extra');
    expect(screen.getByText('Notify me').parentElement).toBe(row);
  });

  it('toggles a Switch when its label is clicked', async () => {
    const user = userEvent.setup();
    render(
      <InlineField label="Notify me">
        {(control) => <Switch {...control} />}
      </InlineField>
    );
    await user.click(screen.getByText('Notify me'));
    expect(
      screen
        .getByRole('switch', { name: 'Notify me' })
        .getAttribute('aria-checked')
    ).toBe('true');
  });

  it('marks a required control without the asterisk in its name', () => {
    render(
      <InlineField label="Accept terms" required id="terms">
        {(control) => <Checkbox {...control} />}
      </InlineField>
    );
    const checkbox = screen.getByRole('checkbox', { name: 'Accept terms' });
    expect(checkbox.id).toBe('terms');
    expect(checkbox.getAttribute('aria-required')).toBe('true');
    expect(screen.getByLabelText('Accept terms')).toBe(checkbox);
    expect(screen.getByText('*').getAttribute('aria-hidden')).toBe('true');
  });

  it('describes the control by its hint and error and marks it invalid', () => {
    render(
      <InlineField
        label="Accept terms"
        hint="Required to continue."
        error="Tick to continue."
      >
        {(control) => <Checkbox {...control} />}
      </InlineField>
    );
    const checkbox = screen.getByRole('checkbox', { name: 'Accept terms' });
    expect(checkbox.getAttribute('aria-invalid')).toBe('true');
    expect(checkbox.hasAttribute('aria-required')).toBe(false);
    const described = (checkbox.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent);
    expect(described).toEqual(['Required to continue.', 'Tick to continue.']);
    expect(screen.getByRole('alert').textContent).toBe('Tick to continue.');
  });
});

describe('Input', () => {
  it('takes typed text, a consumer class and a ref', async () => {
    const user = userEvent.setup();
    const ref = createRef<HTMLInputElement>();
    render(<Input aria-label="Search" className="extra" ref={ref} />);
    const input = screen.getByRole('textbox', { name: 'Search' });
    await user.type(input, 'abc');
    expect(ref.current?.value).toBe('abc');
    expect(input.className).toBe('wp-input extra');
  });
});
