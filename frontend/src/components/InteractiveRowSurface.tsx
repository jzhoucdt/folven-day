import type { ButtonHTMLAttributes, HTMLAttributes, MouseEvent } from 'react';
import './interactive-row-surface.css';

interface InteractiveRowSurfaceProps extends HTMLAttributes<HTMLDivElement> {
  /** Fallback surface click handler for non-button / non-resize clicks (e.g. synthetic container clicks). */
  onSurfaceClick?: (event: MouseEvent<HTMLDivElement>) => void;
}

/**
 * Non-interactive row or card container that hosts a primary stretched-overlay
 * `<InteractiveRowPrimaryButton>` alongside sibling interactive controls
 * (`.interactive-row-action`) without nesting interactive elements.
 */
export function InteractiveRowSurface({
  className,
  onClick,
  onSurfaceClick,
  ...props
}: InteractiveRowSurfaceProps) {
  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    onClick?.(event);
    if (event.defaultPrevented || !onSurfaceClick) return;
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest('button, a, input, select, textarea, [data-resize]')) return;
    onSurfaceClick(event);
  };

  return (
    <div
      {...props}
      onClick={onClick || onSurfaceClick ? handleClick : undefined}
      className={className ? `interactive-row-surface ${className}` : 'interactive-row-surface'}
    />
  );
}

/**
 * Primary row/card `<button>` whose CSS `::after` pseudo-element stretches across
 * the enclosing `InteractiveRowSurface` so full-row click ergonomics are preserved
 * while keeping sibling action buttons out of the button subtree.
 */
export function InteractiveRowPrimaryButton({
  className,
  type = 'button',
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      {...props}
      type={type}
      className={className ? `interactive-row-primary ${className}` : 'interactive-row-primary'}
    />
  );
}
