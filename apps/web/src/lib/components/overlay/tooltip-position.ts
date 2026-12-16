export interface AnchorRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
  width: number;
  height: number;
}

export interface TooltipPlacement {
  top: number;
  left: number;
  /** Hint for the caller to flip the arrow if it draws one. */
  flipped: boolean;
}

const MARGIN = 8;

/** Center the tooltip on its trigger, flipping or shifting it to stay in the viewport. */
export function placeTooltip(
  anchor: AnchorRect,
  tipWidth: number,
  tipHeight: number,
  viewport: { width: number; height: number },
): TooltipPlacement {
  const center = anchor.left + anchor.width / 2;
  let left = center - tipWidth / 2;
  if (left < MARGIN) left = MARGIN;
  if (left + tipWidth > viewport.width - MARGIN) {
    left = viewport.width - MARGIN - tipWidth;
  }

  // Prefer above. If above clips, fall through to below.
  let top = anchor.top - tipHeight - MARGIN;
  let flipped = false;
  if (top < MARGIN) {
    top = anchor.bottom + MARGIN;
    flipped = true;
    // If below also clips, clamp to bottom margin.
    if (top + tipHeight > viewport.height - MARGIN) {
      top = Math.max(MARGIN, viewport.height - MARGIN - tipHeight);
    }
  }

  return { top, left, flipped };
}
