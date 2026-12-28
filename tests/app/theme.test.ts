import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The website's two designs, each with a light and a dark theme that follows
// the device's appearance setting: docs/website.md#design
const root = new URL("../../src/app/", import.meta.url);
const read = (path: string) =>
  readFileSync(new URL(path, root), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
const colorLiteral =
  /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color-mix)\(|(?<![\w-])(?:white|black|red|green|blue|gray|grey|silver)(?![\w-])/i;

// The light values are the first :root block. The dark block overrides them.
function themes(css: string) {
  const light = css.match(/^:root\s*\{([^}]*)\}/m);
  const dark = css.match(
    /^@media \(prefers-color-scheme: dark\)\s*\{\s*:root\s*\{([^}]*)\}\s*\}/m,
  );
  assert.ok(light && dark, "a light :root block and a dark override");
  const values = (block: string) =>
    new Map(
      [...block.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map(
        ([, name, value]) => [name, value.trim().toLowerCase()],
      ),
    );
  const lightValues = values(light[1]);
  const overrides = values(dark[1]);
  return {
    light: lightValues,
    dark: new Map([...lightValues, ...overrides]),
    overrides,
    lightBlock: light[1],
    rest: css.replace(light[0], "").replace(dark[0], ""),
  };
}

function luminance(color: string) {
  const [r, g, b] = [1, 3, 5].map((index) => {
    const value = parseInt(color.slice(index, index + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

// Text needs 4.5:1 against what is behind it, and focus rings 3:1.
for (const { name, group, shared, text, rings } of [
  {
    name: "landing page and notices",
    group: "(site)/site.css",
    shared: [],
    text: [
      ...["--ink", "--copy", "--muted", "--accent"].flatMap((color) => [
        [color, "--paper"],
        [color, "--paper-alt"],
      ]),
      ...["--ink", "--copy", "--accent"].map((color) => [
        color,
        "--accent-tint",
      ]),
      ["--on-accent", "--accent"],
      ["--on-accent", "--accent-hover"],
    ],
    rings: [
      ["--accent", "--paper"],
      ["--accent", "--paper-alt"],
    ],
  },
  {
    name: "documentation",
    group: "(documents)/documents.css",
    // The brand mark's dot keeps its color in both themes.
    shared: ["--brand-dot"],
    text: ["--ink", "--muted"].flatMap((color) => [
      [color, "--paper"],
      [color, "--surface"],
    ]),
    rings: [
      ["--focus", "--paper"],
      ["--focus", "--surface"],
    ],
  },
]) {
  const css = read(group);
  const design = themes(css);

  test(`the ${name} use theme values instead of hard-coded colors`, () => {
    assert.match(design.lightBlock, /color-scheme:\s*light dark;/);
    for (const declaration of design.rest
      .split(/[;{}]/)
      .map((part) => part.trim())
      .filter((part) => /^-?-?[a-z][\w-]*\s*:/i.test(part)))
      assert.doesNotMatch(declaration, colorLiteral, declaration);
    const used = new Set(
      [...css.matchAll(/var\(\s*(--[\w-]+)/g)].map(([, value]) => value),
    );
    assert.deepEqual(
      [...used].filter((value) => !design.light.has(value)),
      [],
      "undefined values",
    );
    assert.deepEqual(
      [...design.light.keys()].filter((value) => !used.has(value)),
      [],
      "unused values",
    );
    // Each color has a dark value, unless both themes share it.
    assert.deepEqual(
      [...design.overrides.keys()].sort(),
      [...design.light]
        .filter(
          ([value, color]) =>
            colorLiteral.test(color) && !shared.includes(value),
        )
        .map(([value]) => value)
        .sort(),
    );
  });

  test(`the ${name} meet the contrast requirements in both themes`, () => {
    for (const scheme of ["light", "dark"] as const)
      for (const [pairs, minimum] of [
        [text, 4.5],
        [rings, 3],
      ] as const)
        for (const [foreground, background] of pairs) {
          const ratio = contrast(
            design[scheme].get(foreground)!,
            design[scheme].get(background)!,
          );
          assert.ok(
            ratio >= minimum,
            `${scheme} ${foreground} on ${background}: ${ratio.toFixed(2)}`,
          );
        }
  });

  test(`the ${name} tint the browser with their page color`, () => {
    const layout = read(group.replace(/[^/]+$/, "layout.tsx"));
    assert.deepEqual(
      [
        ...layout.matchAll(
          /\(prefers-color-scheme: (\w+)\)", color: "([^"]+)"/g,
        ),
      ].map(([, scheme, color]) => [scheme, color]),
      [
        ["light", design.light.get("--paper")],
        ["dark", design.dark.get("--paper")],
      ],
    );
  });
}
