import { describe, expect, it } from 'vitest';
import { placeTooltip, placeWordPreview, type AnchorRect } from './tooltip-position.js';

function rect(top: number, left: number, width = 60, height = 24): AnchorRect {
  return { top, left, width, height, bottom: top + height, right: left + width };
}

const VP = { width: 1024, height: 768 };

describe('placeTooltip', () => {
  it('centers the tooltip above the anchor word when there is room', () => {
    const placement = placeTooltip(rect(200, 400), 200, 80, VP);
    expect(placement.flipped).toBe(false);
    expect(placement.top).toBe(200 - 80 - 8); // above with 8px margin
    // Center: anchor at 400 + 30 = 430; tooltip half-width 100 → left=330.
    expect(placement.left).toBe(330);
  });

  it('flips below when the anchor is too close to the top', () => {
    const placement = placeTooltip(rect(4, 400), 200, 80, VP);
    expect(placement.flipped).toBe(true);
    expect(placement.top).toBe(4 + 24 + 8);
  });

  it('clamps to the left margin when the centered tooltip would overflow left', () => {
    const placement = placeTooltip(rect(200, 4), 200, 80, VP);
    expect(placement.left).toBe(8);
  });

  it('clamps to the right margin when the centered tooltip would overflow right', () => {
    const placement = placeTooltip(rect(200, 1000), 200, 80, VP);
    expect(placement.left).toBe(VP.width - 8 - 200);
  });

  it('falls back to bottom-clamped placement when the tooltip cannot fit above OR below', () => {
    // Neither side has room for the full tooltip.
    const tinyVp = { width: 320, height: 100 };
    const placement = placeTooltip(rect(10, 100, 40, 20), 200, 200, tinyVp);
    expect(placement.flipped).toBe(true);
    expect(placement.top).toBe(8); // clamped to top margin since neither above nor below fits
  });
});

describe('placeWordPreview', () => {
  it('keeps short entries above the word even when there is more room below', () => {
    expect(placeWordPreview(rect(200, 400), 200, 80, VP))
      .toEqual({ edge: 192, left: 330, maxHeight: 184, flipped: false });
  });

  it('fits a long entry below the word without moving it over the pointer', () => {
    const word = rect(300, 400);
    const preview = placeWordPreview(word, 448, 1200, VP);
    expect(preview.flipped).toBe(true);
    expect(preview.edge).toBe(word.bottom + 8);
    expect(preview.edge + preview.maxHeight).toBe(VP.height - 8);
  });

  it('fits a long entry above the word when the lower side is smaller', () => {
    const word = rect(420, 10);
    const preview = placeWordPreview(word, 448, 1200, VP);
    expect(preview.flipped).toBe(false);
    expect(preview.edge).toBe(word.top - 8);
    expect(preview.edge - preview.maxHeight).toBe(8);
    expect(preview.left).toBe(8);
  });
});
