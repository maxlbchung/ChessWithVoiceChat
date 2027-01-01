// Cuts the glass piece sheet (the same artwork the live board uses —
// pieceSvgs.tsx) into one image per piece, so the canvas renderer (video and
// PNG export) can drawImage them per frame. Keyed by PieceKey plus 'neutralK'
// for the Juggernaut boss king.
import { SHEET_CELL, SHEET_STEP, SPRITE_KEYS, sheetUrl, type PieceKey } from './pieceSvgs';

export type SpriteKey = PieceKey | 'neutralK';

export type SpriteCache = Map<SpriteKey, HTMLCanvasElement>;

// The sheet's own resolution; drawImage scales it to the board's square size.
export async function loadAllSprites(): Promise<SpriteCache> {
  const sheet = new Image();
  sheet.src = sheetUrl;
  await sheet.decode();
  const px = sheet.naturalHeight / SHEET_CELL;
  const cell = sheet.naturalHeight;
  const cache: SpriteCache = new Map();
  SPRITE_KEYS.forEach((key, i) => {
    const c = document.createElement('canvas');
    c.width = c.height = cell;
    c.getContext('2d')!.drawImage(sheet, i * SHEET_STEP * px, 0, cell, cell, 0, 0, cell, cell);
    cache.set(key === 'nK' ? 'neutralK' : key, c);
  });
  return cache;
}
