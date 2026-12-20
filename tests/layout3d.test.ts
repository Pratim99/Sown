/**
 * Tests for the 3D board's pure layout math (src/ui/board/three/layout.ts):
 * cell <-> world mapping used for clicking, bead placement inside cups, the
 * stack split that decides when count badges appear, and the sowing arc.
 */
import { describe, expect, it } from 'vitest';
import { CELL_COUNT, RING_CELLS, cellAt, isRing } from '../src/core';
import { MAX_DRAWN_BEADS } from '../src/ui/board/geometry';
import {
  BEAD_RADIUS, CUP_DEPTH, CUP_RADIUS, RING_THICKNESS, arcPoint, beadRestPositions, cellToWorld, cupSurfaceY,
  drawnCounts, hasBrassCup, stackBeads, worldToCell,
} from '../src/ui/board/three/layout';

describe('3D layout', () => {
  it('maps every cell centre back to the same cell', () => {
    for (let cell = 0; cell < CELL_COUNT; cell++) {
      const p = cellToWorld(cell);
      expect(worldToCell(p.x, p.z)).toBe(cell);
      // Anywhere inside the cell's square picks the same cell.
      expect(worldToCell(p.x + 0.49, p.z - 0.49)).toBe(cell);
    }
  });

  it('returns null for points on the engraved margin around the grid', () => {
    expect(worldToCell(-5.2, 0)).toBeNull();
    expect(worldToCell(0, 5.01)).toBeNull();
  });

  it('puts row 0 at the far edge (negative z) and column 0 on the left', () => {
    const topLeft = cellToWorld(cellAt(0, 0));
    expect(topLeft.x).toBeLessThan(0);
    expect(topLeft.z).toBeLessThan(0);
  });

  it('shapes cups as a bowl: deepest in the middle, flush with the board at the rim', () => {
    expect(cupSurfaceY(0)).toBeCloseTo(-CUP_DEPTH, 6);
    expect(cupSurfaceY(CUP_RADIUS)).toBeCloseTo(0, 6);
    expect(cupSurfaceY(CUP_RADIUS / 2)).toBeLessThan(0);
    expect(cupSurfaceY(CUP_RADIUS / 2)).toBeGreaterThan(-CUP_DEPTH);
  });

  it('rests beads inside field cups and on top of the entry ring', () => {
    const field = beadRestPositions(cellAt(4, 4), 3);
    expect(field).toHaveLength(3);
    for (const p of field) expect(p.y).toBeLessThan(BEAD_RADIUS);
    for (const p of beadRestPositions(RING_CELLS[5], 2)) expect(p.y).toBeGreaterThan(RING_THICKNESS);
  });

  it('sets a brass cup in every ring cell except the four corners', () => {
    const cups = RING_CELLS.filter(hasBrassCup);
    expect(cups).toHaveLength(RING_CELLS.length - 4);
    for (const corner of [cellAt(0, 0), cellAt(0, 9), cellAt(9, 0), cellAt(9, 9)]) expect(hasBrassCup(corner)).toBe(false);
    expect(hasBrassCup(cellAt(4, 4))).toBe(false);
  });

  it('rests a lone ring bead on the brass rim, higher than on a corner star', () => {
    const [onCup] = beadRestPositions(cellAt(0, 4), 1);
    const [onStar] = beadRestPositions(cellAt(0, 0), 1);
    expect(onCup.y).toBeGreaterThan(onStar.y);
    expect(onStar.y).toBeGreaterThan(RING_THICKNESS);
  });

  it('never draws more than MAX_DRAWN_BEADS and keeps both colours visible', () => {
    expect(drawnCounts(3, 2)).toEqual([3, 2]);
    expect(drawnCounts(12, 0)).toEqual([MAX_DRAWN_BEADS, 0]);
    const [d, l] = drawnCounts(20, 1);
    expect(d + l).toBe(MAX_DRAWN_BEADS);
    expect(l).toBeGreaterThanOrEqual(1);
  });

  it('assigns the right number of slots to each player', () => {
    const slots = stackBeads(cellAt(2, 2), 2, 3);
    expect(slots.filter((s) => s.player === 0)).toHaveLength(2);
    expect(slots.filter((s) => s.player === 1)).toHaveLength(3);
    expect(isRing(cellAt(2, 2))).toBe(false);
  });

  it('arcs between two points, peaking at the midpoint', () => {
    const a = { x: 0, y: 0, z: 0 };
    const b = { x: 1, y: 0, z: 0 };
    expect(arcPoint(a, b, 0, 1)).toEqual(a);
    expect(arcPoint(a, b, 1, 1)).toEqual(b);
    expect(arcPoint(a, b, 0.5, 1).y).toBeCloseTo(1);
  });
});
