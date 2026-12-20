import { GRID } from './model.ts';

// Display subdivisions never change the 32-cell document coordinate system.
export const gridSizes = [GRID, 64, 128, 256, 320, 3200];
export type GridOptions = { gridSize: number; showGrid: boolean; showPaths: boolean; snap: boolean };
export const defaultGrid: GridOptions = { gridSize: GRID, showGrid: true, showPaths: false, snap: true };
export const gridLabel = (size: number) => size + '×' + size;
export const stepLabel = (size: number) => (size === GRID ? '1' : '1/' + size / GRID) + ' マス';

// Keep every displayed intersection on the selected lattice, even in decimal mode.
export function visibleGrid(size: number, width: number) {
  return gridSizes.findLast(n => size % n === 0 && width / n >= 2.25) ?? GRID;
}

export const zoomLevels = [.5, .75, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 4, 6, 8, 12, 16, 24, 32, 48, 64];
export function zoomForGrid(size: number, baseWidth: number) {
  return zoomLevels.find(z => baseWidth * z >= size * 5) ?? zoomLevels.at(-1)!;
}

// Batch the grid lines by weight. Reuse the geometry while the pointer moves.
const grids = new Map<number, string>();
export function gridLines(size: number) {
  const cached = grids.get(size);
  if (cached) return cached;
  const groups = { subdivision: '', tenth: '', half: '', minor: '', major: '' };
  for (let i = 1; i < size; i++) {
    const v = i * GRID / size;
    const level = v % 4 === 0 ? 'major' : Number.isInteger(v) ? 'minor' :
      Number.isInteger(v * 2) ? 'half' : size === 3200 && i % 10 === 0 ? 'tenth' : 'subdivision';
    groups[level] += `M${v} 0V${GRID}M0 ${v}H${GRID}`;
  }
  const markup = Object.entries(groups).map(([level, d]) =>
    d ? `<path class="${level}" d="${d}"/>` : '').join('');
  grids.set(size, markup);
  return markup;
}
