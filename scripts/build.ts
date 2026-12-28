import { spawn } from "node:child_process";
import { once } from "node:events";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import type { Readable } from "node:stream";
import { stripVTControlCharacters } from "node:util";

// Builds the production website and API. Every warning the build prints fails
// it, so a new one can't hide among warnings that print on every build
// (#815): a `⚠` line of Next's, or Turbopack's warning summary, named by each
// issue's location and title. Allow a `⚠` line only by name below, with its
// reason, and a Turbopack warning with next.config.ts's turbopack.ignoreIssue,
// which keeps it out of the build's output.
const allowedWarnings = [
  // Next prints this in CI, where no job keeps a .next/cache. It describes
  // the build machine's cache, not the code or its dependencies.
  "⚠ No build cache found.",
];
const turbopackWarnings = /^Turbopack build encountered \d+ warnings?:$/;

const warnings: string[] = [];
function collectWarnings(output: Readable) {
  let summary = false;
  let previous = "";
  const lines = createInterface({ input: output });
  lines.on("line", (printed) => {
    const line = stripVTControlCharacters(printed).trim();
    if (turbopackWarnings.test(line)) {
      summary = true;
      warnings.push(line);
    } else if (summary && line.startsWith("Warning: ")) {
      // An issue's location, when it has one, prints just before its title.
      warnings.push(
        previous && !turbopackWarnings.test(previous)
          ? `${previous} ${line}`
          : line,
      );
    } else if (
      line.includes("⚠") &&
      !allowedWarnings.some((allowed) => line.startsWith(allowed))
    )
      warnings.push(line);
    previous = line;
  });
  return once(lines, "close");
}

const build = spawn(
  process.execPath,
  [resolve("node_modules/next/dist/bin/next"), "build"],
  { stdio: ["inherit", "pipe", "pipe"] },
);
build.stdout.pipe(process.stdout);
build.stderr.pipe(process.stderr);
const [[code]] = await Promise.all([
  once(build, "close"),
  collectWarnings(build.stdout),
  collectWarnings(build.stderr),
]);
if (code !== 0) {
  console.error("The production build failed.");
  process.exitCode = 1;
} else if (warnings.length) {
  console.error(
    `The production build printed warnings, which fail it:\n${warnings.join("\n")}`,
  );
  process.exitCode = 1;
}
