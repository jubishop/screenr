// Gives each AbortSignal.timeout in the process the hang bound, so load that
// holds a fake reply for many seconds times out no request, and only a hang
// does. A test loads it into a child process that catalogClock() can't reach,
// through hangRequestTimeouts in catalog-clock.ts (#881). It is plain
// JavaScript because NODE_OPTIONS loads it into npm's own process too,
// without tsx, where Node needs the `.ts` import that tsc refuses.
import { hang } from "./process-waits.ts";

const timeout = AbortSignal.timeout.bind(AbortSignal);
AbortSignal.timeout = () => timeout(hang);
