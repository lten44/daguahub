import { expect, it } from "vitest";
import { gridRegions } from "./mediaReuse";

it("splits odd dimensions without overlap, padding or dropped edge pixels", () => {
  const cells = gridRegions(517, 513, 2, 3);
  expect(cells.map(cell => [cell.row, cell.column])).toEqual([[0, 0], [0, 1], [0, 2], [1, 0], [1, 1], [1, 2]]);
  const coverage = new Uint8Array(517 * 513);
  for (const cell of cells) for (let y = cell.y; y < cell.y + cell.height; y++)
    for (let x = cell.x; x < cell.x + cell.width; x++) coverage[y * 517 + x]++;
  expect(coverage.every(count => count === 1)).toBe(true);
});
it("rejects fractional and out-of-range grid requests", () => {
  for (const [rows, columns] of [[0, 2], [2.5, 2], [7, 1], [1, 7]]) expect(() => gridRegions(517, 513, rows, columns)).toThrow();
});
