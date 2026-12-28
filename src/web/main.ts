import { db } from "../server/db";
import { logFailure, printOnlyErrorFields, reportsSent } from "../server/log";
import { startServer } from "./server";

// Runs the web service, screenr-web, and `npm run dev`.
if (process.env.NODE_ENV === "production") printOnlyErrorFields();
const server = await startServer({
  host: process.env.HOST ?? "127.0.0.1",
  port: Number(process.env.PORT ?? 3000),
});
console.log(`Screenr's server is listening on port ${server.port}.`);
// An exception that nothing catches, or a rejection that nothing handles,
// which Node raises as one, belongs to no request, so the others go on.
process.on("uncaughtException", (error, origin) =>
  logFailure("web error uncaught", { origin }, error),
);
for (const signal of ["SIGTERM", "SIGINT"] as const)
  process.once(signal, async () => {
    await server.stop();
    await reportsSent();
    await db.end();
    process.exit();
  });
