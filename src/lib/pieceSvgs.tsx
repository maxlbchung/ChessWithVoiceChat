// Chess piece artwork — cast glass. All thirteen pieces are one baked bitmap
// (src/textures/glass/pieces.webp: clear pearl for white, smoked onyx for
// black, grey smoke for the neutral Juggernaut), lit per pixel offline by
// src/textures/glass/generate.mjs. Geometry is Cburnett (CC BY-SA 3.0, via
// Wikimedia); edit it there.
//
// Each piece shows its cell of the sheet through a 45x45 viewport, two nodes
// per piece, which is what keeps restyles, hit tests and repaints cheap on
// phones (see "Board performance" in docs/ARCHITECTURE.md). The <svg> ignores
// pointer events (its wrapper takes them), and renderPiece() returns the same
// element for the same piece and size so React skips the subtree. The HTML
// entries preload the sheet.

import type { ReactElement } from 'react';
import sheetUrl from '../textures/glass/pieces.webp';

type PieceKey = 'wP' | 'wR' | 'wN' | 'wB' | 'wQ' | 'wK' | 'bP' | 'bR' | 'bN' | 'bB' | 'bQ' | 'bK';
export type SpriteKey = PieceKey | 'nK';

// The sheet's cell order, and its geometry in piece units.
export const SPRITE_KEYS: SpriteKey[] = ['wP', 'wR', 'wN', 'wB', 'wQ', 'wK', 'bP', 'bR', 'bN', 'bB', 'bQ', 'bK', 'nK'];
export const SHEET_STEP = 50;
export const SHEET_CELL = 45;
export { sheetUrl };

const spriteEls = new Map<string, ReactElement>();
function drawPiece(key: SpriteKey, size: number): ReactElement {
  const cacheKey = `${key}@${size}`;
  const hit = spriteEls.get(cacheKey);
  if (hit) return hit;
  // Sizes follow the board's measured width, so a resize mints new ones;
  // drop the lot now and then rather than grow without bound.
  if (spriteEls.size > 400) spriteEls.clear();
  const i = SPRITE_KEYS.indexOf(key);
  const el = (
    <svg xmlns="http://www.w3.org/2000/svg" version="1.1" viewBox={`${i * SHEET_STEP} 0 ${SHEET_CELL} ${SHEET_CELL}`} width={size} height={size} pointerEvents="none">
      <image href={sheetUrl} width={SPRITE_KEYS.length * SHEET_STEP} height={SHEET_CELL} />
    </svg>
  );
  spriteEls.set(cacheKey, el);
  return el;
}

export function renderPiece(key: PieceKey, size: number): ReactElement {
  return drawPiece(key, size);
}

// Neutral "no color" king — the Juggernaut: same king, smoke-grey glass, so
// it reads as belonging to neither side.
export function renderNeutralKing(size: number): ReactElement {
  return drawPiece('nK', size);
}

// Map merge-engine piece letter → list of standard piece codes whose SVG
// glyphs we stack to depict the merged piece.
export function lettersToPieceKeys(letter: string): PieceKey[] {
  const isWhite = letter === letter.toUpperCase();
  const c: 'w' | 'b' = isWhite ? 'w' : 'b';
  const up = letter.toUpperCase();
  switch (up) {
    case 'P': return [`${c}P` as PieceKey];
    case 'K': return [`${c}K` as PieceKey];
    case 'S': return [`${c}K` as PieceKey];  // Slime big-king tile — king glyph
    case 'R': return [`${c}R` as PieceKey];
    case 'N': return [`${c}N` as PieceKey];
    case 'B': return [`${c}B` as PieceKey];
    case 'Q': return [`${c}Q` as PieceKey];
    case 'C': return [`${c}R` as PieceKey, `${c}N` as PieceKey];  // rook + knight
    case 'A': return [`${c}B` as PieceKey, `${c}N` as PieceKey];  // bishop + knight
    case 'Z': return [`${c}Q` as PieceKey, `${c}N` as PieceKey];  // queen + knight
    default:  return [];
  }
}

export type { PieceKey };
