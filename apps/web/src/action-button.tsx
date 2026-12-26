import type { ComponentProps } from 'react';

/**
 * A button that keeps its focus while it is unavailable. Browsers move focus to the
 * page body when a focused button becomes `disabled`, which loses a keyboard user's place.
 */
export function ActionButton({ disabled = false, onClick, ...props }: ComponentProps<'button'>) {
  return (
    <button
      type="button" {...props} aria-disabled={disabled || undefined}
      onClick={(event) => {
        if (disabled) event.preventDefault();
        else onClick?.(event);
      }}
    />
  );
}
