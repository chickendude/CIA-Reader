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

function centeredLeft(anchor: AnchorRect, width: number, viewportWidth: number) {
  const left = anchor.left + (anchor.width - width) / 2;
  return Math.max(MARGIN, Math.min(left, viewportWidth - MARGIN - width));
}

// Pin the edge nearest the word so a growing definition cannot cover it.
// Keep short previews above the word and give long ones the roomier side.
export function placeWordPreview(
  anchor: AnchorRect,
  tipWidth: number,
  contentHeight: number,
  viewport: { width: number; height: number },
) {
  const above = Math.max(0, anchor.top - 2 * MARGIN);
  const below = Math.max(0, viewport.height - anchor.bottom - 2 * MARGIN);
  const flipped = contentHeight > above && below > above;
  return {
    left: centeredLeft(anchor, tipWidth, viewport.width),
    edge: flipped ? anchor.bottom + MARGIN : anchor.top - MARGIN,
    maxHeight: flipped ? below : above,
    flipped,
  };
}

/** Center the tooltip on its trigger, flipping or shifting it to stay in the viewport. */
export function placeTooltip(
  anchor: AnchorRect,
  tipWidth: number,
  tipHeight: number,
  viewport: { width: number; height: number },
): TooltipPlacement {
  const left = centeredLeft(anchor, tipWidth, viewport.width);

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
