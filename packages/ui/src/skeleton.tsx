import type * as React from 'react';
import { Slot, Slottable } from '@radix-ui/react-slot';
import { cva, type VariantProps } from 'class-variance-authority';

import { cn } from './cn';

/**
 * The class names for a skeleton, by shape. `bar` stands in for a line of
 * text; `circle` for an avatar or icon. The package ships no rule for any of
 * them: each product styles `wp-skeleton` in its own design.
 */
export const skeletonVariants = cva('wp-skeleton', {
  variants: {
    shape: {
      bar: '',
      circle: 'wp-skeleton--circle',
    },
  },
  defaultVariants: {
    shape: 'bar',
  },
});

/** The shapes a Skeleton can take. */
export type SkeletonShape = NonNullable<
  VariantProps<typeof skeletonVariants>['shape']
>;

/** Props for Skeleton: a shape, asChild and span attributes, sized and drawn by product CSS. */
export interface SkeletonProps extends React.HTMLAttributes<HTMLSpanElement> {
  /** What the placeholder stands in for. Defaults to `bar`. */
  shape?: SkeletonShape | undefined;
  /**
   * Render the single child element, such as a `div` or a table cell, with the
   * skeleton's classes and attributes merged onto it instead of a `<span>`.
   */
  asChild?: boolean;
  /** A ref to the placeholder element. */
  ref?: React.Ref<HTMLSpanElement>;
}

/**
 * One unstyled placeholder block, the slot each product draws its own loading
 * look into through the `wp-skeleton` class or `[data-slot="skeleton"]`.
 * Decorative on its own, so it is hidden from assistive technology; the
 * SkeletonRegion around it carries the busy state and the spoken label.
 *
 * @param props - The shape, asChild, class, style and span attributes.
 * @returns The placeholder, or the slotted child when `asChild` is set.
 */
export function Skeleton({
  shape,
  asChild = false,
  className,
  ref,
  ...props
}: SkeletonProps): React.JSX.Element {
  const Component = asChild ? Slot : 'span';
  return (
    <Component
      ref={ref}
      aria-hidden="true"
      data-slot="skeleton"
      className={cn(skeletonVariants({ shape }), className)}
      {...props}
    />
  );
}

/** Props for SkeletonRegion: whether it is busy, what to call the wait, asChild and div attributes. */
export interface SkeletonRegionProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'aria-busy'
> {
  /** Whether the region's content is still loading. Defaults to true. */
  busy?: boolean;
  /**
   * Visually hidden text a screen reader finds inside the region while it is
   * busy, such as `Loading issues`. Left out, the region is only marked busy.
   */
  label?: string | undefined;
  /**
   * Render the single child element, such as a list or a table body, as the
   * region instead of a `<div>`, with the label appended inside it.
   */
  asChild?: boolean;
  /** A ref to the region element. */
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * The region whose content is loading. It sets `aria-busy` while `busy`, so
 * assistive technology waits for the real content, and carries an optional
 * visually hidden `label`. It ships no look of its own.
 *
 * @param props - The busy flag, label, asChild and div attributes.
 * @returns The region, or the slotted child when `asChild` is set.
 */
export function SkeletonRegion({
  busy = true,
  label,
  asChild = false,
  children,
  ref,
  ...props
}: SkeletonRegionProps): React.JSX.Element {
  const Component = asChild ? Slot : 'div';
  return (
    <Component
      ref={ref}
      aria-busy={busy}
      data-slot="skeleton-region"
      {...props}
    >
      <Slottable>{children}</Slottable>
      {busy && label !== undefined && (
        <span className="wp-sr-only">{label}</span>
      )}
    </Component>
  );
}

/** Props for SkeletonRows: how many rows, what to call the wait, and div attributes. */
export interface SkeletonRowsProps extends Omit<
  React.HTMLAttributes<HTMLDivElement>,
  'children' | 'role' | 'aria-label'
> {
  /** How many placeholder rows to draw. Defaults to 3. */
  count?: number;
  /** What a screen reader says while the rows stand in. Defaults to `Loading`. */
  label?: string;
  /** A ref to the status element. */
  ref?: React.Ref<HTMLDivElement>;
}

/**
 * A run of unstyled placeholder rows, each a title and a trailing meta
 * Skeleton, for a product to lay out through the `wp-skeleton-row`,
 * `wp-skeleton-title` and `wp-skeleton-meta` classes. The run is a busy status
 * named by `label`.
 *
 * @param props - The row count, label and div attributes.
 * @returns The status element with its rows.
 */
export function SkeletonRows({
  count = 3,
  label = 'Loading',
  className,
  ref,
  ...props
}: SkeletonRowsProps): React.JSX.Element {
  return (
    <div
      ref={ref}
      role="status"
      aria-busy="true"
      aria-label={label}
      className={cn('wp-skeleton-rows', className)}
      {...props}
    >
      {Array.from({ length: Math.max(0, count) }, (_, index) => (
        <div key={index} className="wp-skeleton-row">
          <Skeleton className="wp-skeleton-title" />
          <Skeleton className="wp-skeleton-meta" />
        </div>
      ))}
    </div>
  );
}
