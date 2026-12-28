import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// The record of the App Store's App Privacy label, which has no API
// (docs/running-screenr.md#app-privacy-label). Recording the policy's text
// makes each change to it check the label too, and bin/app-store-prepare stops
// for a data type that isn't on App Store Connect's website yet.

const { default: Privacy } =
  await import("../../src/app/(documents)/privacy/page");
const record = JSON.parse(
  await readFile(
    join(import.meta.dirname, "../../app-store/privacy-label.json"),
    "utf8",
  ),
) as {
  dataTypes: { type: string; purposes: string[]; onWebsite: boolean }[];
  policy: { checkedOn: string; sha256: string };
};

test("the App Privacy label was checked against the privacy policy's current text", () => {
  // What a reader sees, so a change to the page's markup alone doesn't count.
  const text = renderToStaticMarkup(createElement(Privacy))
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const sha256 = createHash("sha256").update(text).digest("hex");
  assert.equal(
    record.policy.sha256,
    sha256,
    `The privacy policy changed since the App Privacy label was last checked against it. Check that app-store/privacy-label.json names each type of data the policy says Screenr collects, and add a missing one with "onWebsite": false. Then set its policy.sha256 to ${sha256} and policy.checkedOn to today. See docs/running-screenr.md#app-privacy-label.`,
  );
  assert.match(record.policy.checkedOn, /^\d{4}-\d{2}-\d{2}$/);
});

test("the App Privacy label names each data type once, with its purposes and whether the website has it", () => {
  const types = record.dataTypes.map(({ type }) => type);
  assert.ok(types.length);
  assert.equal(new Set(types).size, types.length);
  for (const { type, purposes, onWebsite } of record.dataTypes) {
    assert.ok(typeof type === "string" && type);
    assert.ok(purposes.length, `${type} has no purpose`);
    assert.equal(typeof onWebsite, "boolean", `${type}'s onWebsite`);
  }
});
