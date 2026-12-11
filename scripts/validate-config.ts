const required = [
  "DATABASE_URL",
  "BETTER_AUTH_URL",
  "BETTER_AUTH_SECRET",
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "TMDB_READ_TOKEN",
  "EMAIL_FROM",
  "RESEND_API_KEY",
];
for (const key of required)
  if (!process.env[key]?.trim())
    throw new Error(`Set ${key} before deployment.`);
if (process.env.BETTER_AUTH_SECRET!.length < 32)
  throw new Error(
    "BETTER_AUTH_SECRET must contain at least 32 random characters.",
  );
if (new URL(process.env.BETTER_AUTH_URL!).protocol !== "https:")
  throw new Error("Production requires an HTTPS public URL.");
if (process.env.EMAIL_TRANSPORT !== "resend")
  throw new Error("Production requires EMAIL_TRANSPORT=resend.");
// Optional: docs/data-and-access.md#client-headers
const minimumBuild = process.env.SCREENR_IOS_MINIMUM_BUILD?.trim();
if (minimumBuild && !/^\d{1,15}$/.test(minimumBuild))
  throw new Error(
    "SCREENR_IOS_MINIMUM_BUILD must be a whole number of at most 15 digits.",
  );
// Optional: docs/deployment.md#provisioning
const install = process.env.SCREENR_IPHONE_INSTALL_URL?.trim();
if (
  install &&
  !(URL.canParse(install) && new URL(install).protocol === "https:")
)
  throw new Error("SCREENR_IPHONE_INSTALL_URL must be an https URL.");
// Optional: docs/data-and-access.md#content-reports
const owner = process.env.SCREENR_OWNER_EMAIL?.trim();
if (owner && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(owner))
  throw new Error("SCREENR_OWNER_EMAIL must be an email address.");
const pushover = ["PUSHOVER_API_KEY", "PUSHOVER_USER_KEY"].filter((name) =>
  process.env[name]?.trim(),
);
if (pushover.length === 1)
  throw new Error(
    "Set both PUSHOVER_API_KEY and PUSHOVER_USER_KEY, or neither.",
  );
if (process.env.SCREENR_TEST_TMDB_URL || process.env.SCREENR_TEST_WIKIDATA_URL)
  throw new Error("Remove the test catalog override from production.");
console.log(
  "Production configuration is present. Provider verification is a separate deployment check.",
);
