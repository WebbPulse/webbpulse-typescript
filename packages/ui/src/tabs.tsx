import type * as React from 'react';
import * as TabsPrimitive from '@radix-ui/react-tabs';

import { cn } from './cn';

/** One tab: its value, its label and the panel it shows. */
export interface TabItem<Value extends string> {
  /** Identifies the tab; unique within the Tabs. */
  value: Value;
  /** The tab's label. */
  label: React.ReactNode;
  /** The panel shown while the tab is selected. */
  content: React.ReactNode;
  /** A count shown beside the label, such as the number of open issues. */
  count?: number;
  /** Shown but not selectable. */
  disabled?: boolean;
}

/** Props for Tabs: the tabs, the selected one and the tab list's name. */
export interface TabsProps<Value extends string> {
  /** The tabs, in order. */
  tabs: readonly TabItem<Value>[];
  /** The selected tab. Pass it with `onValueChange` to control the tabs. */
  value?: Value;
  /** The tab an uncontrolled Tabs starts on. Defaults to the first. */
  defaultValue?: Value;
  /** Called with the newly selected tab's value. */
  onValueChange?: (value: Value) => void;
  /** The tab list's accessible name. */
  label: string;
  /** Extra classes for the wrapper, appended after its own. */
  className?: string;
}

/**
 * Tabs on Radix Tabs: a named tablist whose tabs move with the arrow keys, Home
 * and End, selecting as focus moves, each wired to its tabpanel. Works
 * controlled, through `value` and `onValueChange`, or uncontrolled, through
 * `defaultValue`.
 *
 * @param props - The tabs, the selected value and the tab list's label.
 * @returns The tab list and the selected tab's panel.
 */
export function Tabs<Value extends string>({
  tabs,
  value,
  defaultValue,
  onValueChange,
  label,
  className,
}: TabsProps<Value>): React.JSX.Element {
  const initial = defaultValue ?? tabs[0]?.value;
  return (
    <TabsPrimitive.Root
      className={cn('wp-tabs', className)}
      {...(value === undefined ? {} : { value })}
      {...(initial === undefined ? {} : { defaultValue: initial })}
      onValueChange={(next) => {
        const tab = tabs.find((candidate) => candidate.value === next);
        if (tab !== undefined) {
          onValueChange?.(tab.value);
        }
      }}
    >
      <TabsPrimitive.List className="wp-tabs-list" aria-label={label}>
        {tabs.map((tab) => (
          <TabsPrimitive.Trigger
            key={tab.value}
            value={tab.value}
            className="wp-tabs-trigger"
            disabled={tab.disabled === true}
          >
            {tab.label}
            {tab.count !== undefined && (
              <span className="wp-tabs-count">{tab.count}</span>
            )}
          </TabsPrimitive.Trigger>
        ))}
      </TabsPrimitive.List>
      {tabs.map((tab) => (
        <TabsPrimitive.Content
          key={tab.value}
          value={tab.value}
          className="wp-tabs-panel"
        >
          {tab.content}
        </TabsPrimitive.Content>
      ))}
    </TabsPrimitive.Root>
  );
}
