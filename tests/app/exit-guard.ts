import { after, afterEach, type TestContext } from "node:test";
import { relative } from "node:path";
import { hang } from "./process-waits";

// npm test and test:coverage load this module into every application test
// file's process with --import. node:test ends a file only once nothing holds
// its process open, so work that a test or hook left running, such as a
// timer, a socket, or a worker loop, kept the file, and the whole run, open
// with nothing failed (#647). Once the file's tests finish, this module ends
// a process that still runs:
//
// - After every test passed, once `hang` passes, it fails the file and lists
//   what held it open. Closing what the tests opened, such as a socket, waits
//   on the machine, so only a hang reaches the bound.
// - After a test failed, as soon as the file's after hooks finish and its
//   report is out, as --test-force-exit would. What the test left running,
//   such as a wait it never finished, would otherwise hold the file for the
//   whole bound.
//
// --test-force-exit would end every file at once, but it would also hide a
// passing file's leak. docs/testing.md#hung-tests-and-open-files

const tests: TestContext[] = [];
let bound: NodeJS.Timeout | undefined;
let prompt: NodeJS.Timeout | undefined;

// The process is exiting on its own, so nothing held it open.
function exiting() {
  clearTimeout(bound);
  clearTimeout(prompt);
}
process.on("beforeExit", exiting);

function failed() {
  return tests.some((test) => !test.passed);
}

// Settles once node:test's report is out: it unpipes from stdout once its last
// result is written. node:test ends the report on the first beforeExit.
// endOnceReported usually emits that one, but Node fires it itself when a test
// awaits something that nothing left running can settle. The report then ends
// with the file's last test, and can be out before endOnceReported runs, so
// this listens from the first beforeExit, whichever it is.
const reported = new Promise<void>((settle) => {
  // Once stdout breaks, as when the runner is killed, the report has unpiped,
  // perhaps before any beforeExit, and no result can reach the runner.
  process.stdout.once("close", () => settle());
  process.once("beforeExit", () => {
    process.stdout.once("unpipe", () => settle());
    // node:test removes its error listener once it ends the report, and then
    // an error from what a failed test left running would end the process with
    // results unsent. Putting it back still lets the reporter's own errors
    // through.
    process.on("removeListener", (event, listener) => {
      if (event === "uncaughtException" && failed())
        process.on(event, listener);
    });
  });
});

// Ends the process once every result has reached the runner. node:test queues
// results faster than it writes them, so a flushed stdout doesn't mean they
// are all out (#966). As --test-force-exit does, this has node:test end its
// report and waits for it. The bound stays set in case the report never ends.
function endOnceReported() {
  process.off("beforeExit", exiting);
  process.emit("beforeExit", 1);
  void reported.then(() => {
    process.stdout.write("", () => process.exit(1));
  });
}

// afterEach hooks run only for tests, so the context is a test's. Whether it
// passed is read only after the file's tests finish: node:test skips a test's
// later after hooks once one throws, as the failure guard's check does, so a
// hook added here could miss that failure.
afterEach((context) => {
  tests.push(context as TestContext);
});

// node:test runs a file's root after hooks once its last test finishes, in
// the order they were added, so this one runs first and the one it adds runs
// last. Unref'd timers never hold the process open themselves.
after((context) => {
  bound = setTimeout(() => {
    const file = relative(process.cwd(), process.argv[1] ?? "");
    process.stderr.write(
      `${file} was still running ${hang / 1000} seconds after its tests finished, held open by: ${process.getActiveResourcesInfo().join(", ")}. Stop what its tests start, such as a timer, server, or worker loop, in a finally or an after hook.\n`,
    );
    process.exit(1);
  }, hang).unref();
  // node:test skips the rest of the root after hooks once one fails, this one
  // included, and then the bound above ends the file.
  (context as TestContext).after(() => {
    if (failed()) prompt = setTimeout(endOnceReported).unref();
  });
});
