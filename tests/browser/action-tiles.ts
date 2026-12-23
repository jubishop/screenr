import { expect, type Locator } from "@playwright/test";

// The three tiles of src/components/action-tiles.tsx, in either form.

async function box(locator: Locator) {
  const bounds = await locator.boundingBox();
  if (!bounds) throw new Error(`${locator} has no layout box`);
  return bounds;
}

const parts = async (row: Locator) => {
  const tiles = await row.locator(".tile").all();
  expect(tiles).toHaveLength(3);
  return Promise.all(
    tiles.map(async (tile) => ({
      tile: await box(tile),
      icon: await box(tile.locator("svg")),
      label: await box(tile.locator(".tile-label")),
    })),
  );
};

// Equal tiles on one line, each with its icon above its label. Returns the
// tiles' boxes.
export async function expectTileRow(row: Locator) {
  const shown = await parts(row);
  const tiles = shown.map(({ tile }) => tile);
  for (const [index, tile] of tiles.entries()) {
    expect(tile.y).toBe(tiles[0].y);
    expect(tile.height).toBe(tiles[0].height);
    expect(Math.abs(tile.width - tiles[0].width)).toBeLessThan(1);
    if (index)
      expect(tile.x).toBeGreaterThan(
        tiles[index - 1].x + tiles[index - 1].width,
      );
  }
  for (const { icon, label } of shown)
    expect(label.y).toBeGreaterThanOrEqual(icon.y + icon.height);
  return tiles;
}

// A tile to a line, each as wide as the row, with its icon beside its label.
export async function expectTileStack(row: Locator) {
  const { y, width } = await box(row);
  let bottom = y;
  for (const { tile, icon, label } of await parts(row)) {
    expect(tile.width).toBe(width);
    expect(tile.y).toBeGreaterThanOrEqual(bottom);
    bottom = tile.y + tile.height;
    expect(label.x).toBeGreaterThanOrEqual(icon.x + icon.width);
    expect(label.y).toBeLessThan(icon.y + icon.height);
  }
}

export const tilesStacked = (row: Locator) =>
  row.evaluate((element) => {
    const [first, second] = [...element.children].map((tile) =>
      tile.getBoundingClientRect(),
    );
    return second.top >= first.bottom;
  });

// The label font of phones without Avenir Next, which is wider.
export const useArial = (row: Locator) =>
  row.evaluate(() => {
    document.body.style.fontFamily = 'Arial, "Liberation Sans"';
  });
