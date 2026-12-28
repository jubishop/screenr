// The web service's program, which `npm run dev` skips: it runs src/web/main.ts,
// the server itself, from source. The web unit names it, as it named the
// server.js of the Next.js releases that a rollback can return to:
// docs/deployment.md#rollbacks-to-a-nextjs-release
import { register } from "tsx/esm/api";

register();
await import("./src/web/main.ts");
