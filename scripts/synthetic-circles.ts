// Builds N synthetic one-year circles, the data the docs' performance
// measurements use, in this checkout's own database for them:
// npm run synthetic-circles -- <N>
// See docs/development-workflow.md#synthetic-circles.
import { readFile } from "node:fs/promises";
import { Client } from "pg";
import {
  checkoutDatabase,
  prepareTestDatabase,
  testDatabaseURL,
} from "./checkout";

// The server and credentials of the application tests' database.
const server = new URL(testDatabaseURL);
const testDatabase = server.pathname.slice(1);
const name = process.env.SCREENR_PERF_DATABASE || checkoutDatabase("perf");
const circles = process.argv.length === 3 ? Number(process.argv[2]) : NaN;
// The build truncates every member, so it runs only in a test database of its
// own, which tests never reset under it.
const refusal = !(Number.isSafeInteger(circles) && circles >= 1)
  ? "Give the number of circles to build: npm run synthetic-circles -- <N>"
  : !/^[a-z0-9_]+_test$/.test(name) || name.length > 63
    ? `SCREENR_PERF_DATABASE must name a database ending in _test (at most 63 lowercase letters, digits, and underscores), not ${name}.`
    : name === testDatabase
      ? `SCREENR_PERF_DATABASE must name a database apart from the application tests' ${testDatabase}.`
      : undefined;
if (refusal) {
  console.error(refusal);
  process.exit(1);
}

// Plans match production's only under its memory and parallelism settings.
const settings = await readFile(
  new URL("../ops/host/postgresql.conf", import.meta.url),
  "utf8",
);
const production = ["work_mem", "max_parallel_workers_per_gather"].map(
  (setting) => {
    const value = settings.match(
      new RegExp(`^${setting}\\s*=\\s*'?([^'\\s]+)'?\\s*$`, "m"),
    )?.[1];
    if (!value) throw new Error(`ops/host/postgresql.conf sets no ${setting}.`);
    return [setting, value] as const;
  },
);

server.pathname = "/postgres";
const admin = new Client({ connectionString: server.href });
await admin.connect();
try {
  await prepareTestDatabase(admin, name);
  for (const [setting, value] of production)
    await admin.query(
      `ALTER DATABASE "${name}" SET ${setting} = ${admin.escapeLiteral(value)}`,
    );
} finally {
  await admin.end();
}

server.pathname = `/${name}`;
process.env.DATABASE_URL = server.href;
// Migrations build Better Auth's tables, and its options need these.
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.BETTER_AUTH_SECRET =
  "screenr-synthetic-circles-only-secret-32-characters";
const { migrate } = await import("./migrate");
const { db } = await import("../src/server/db");

// Each circle has 15 mutual friends with about a year of activity: 4,800
// entries of every kind, 12,750 replies over them, and about 7,200 entry and
// 9,500 reply reactions. Member IDs name their circle, as c3m7. Replica mode
// skips triggers, such as notifications and screen changes, and foreign key
// checks. Issue #581 measured with this data.
const build = `
SET session_replication_role = replica;
TRUNCATE "user", verification, title RESTART IDENTITY CASCADE;

INSERT INTO title(id,kind,tmdb_id,name)
SELECT 'movie:'||n,'movie',n,'Title '||n FROM generate_series(1,1500) n;

CREATE TEMP TABLE person AS
SELECT c AS circle,m AS member,'c'||c||'m'||m AS id
FROM generate_series(1,${circles}) c, generate_series(1,15) m;

INSERT INTO "user"(id,name,email,"emailVerified","createdAt","updatedAt")
SELECT id,id,id||'@example.test',true,now(),now() FROM person;
INSERT INTO profile(user_id,username,display_name) SELECT id,id,id FROM person;
INSERT INTO friendship(low_id,high_id,requested_by,accepted_at)
SELECT least(a.id,b.id),greatest(a.id,b.id),least(a.id,b.id),now()
FROM person a JOIN person b ON a.circle=b.circle AND a.member<b.member;

-- Each person's titles: k-th title is ((member*37+circle*11+k) % 1500)+1.
CREATE TEMP TABLE pick AS
SELECT p.id AS owner_id,p.circle,k,'movie:'||(((p.member*37+p.circle*11+k) % 1500)+1) AS title_id,
  now()-random()*interval '365 days' AS at
FROM person p, generate_series(1,190) k;

INSERT INTO conversation(id,owner_id,title_id)
SELECT gen_random_uuid(),owner_id,title_id FROM pick;

INSERT INTO watch_progress(id,conversation_id,owner_id,title_id,status,created_at,activity_at)
SELECT gen_random_uuid(),c.id,p.owner_id,p.title_id,CASE WHEN k%2=0 THEN 'finished' ELSE 'watching' END,p.at,p.at
FROM pick p JOIN conversation c USING (owner_id,title_id) WHERE k<=100;
INSERT INTO review(id,conversation_id,owner_id,title_id,rating,created_at,activity_at)
SELECT gen_random_uuid(),c.id,p.owner_id,p.title_id,1+k%5,p.at+interval '1 hour',p.at+interval '1 hour'
FROM pick p JOIN conversation c USING (owner_id,title_id) WHERE k<=60;
INSERT INTO top_ten_entry(id,conversation_id,owner_id,title_id,rank,added_at,created_at,activity_at)
SELECT gen_random_uuid(),c.id,p.owner_id,p.title_id,k,p.at,p.at,p.at
FROM pick p JOIN conversation c USING (owner_id,title_id) WHERE k<=10;
INSERT INTO feed_item(id,conversation_id,owner_id,title_id,item_type,active,created_at,activity_at)
SELECT gen_random_uuid(),c.id,p.owner_id,p.title_id,CASE WHEN k<=140 THEN 'recommended' ELSE 'want_to_watch' END,true,p.at,p.at
FROM pick p JOIN conversation c USING (owner_id,title_id) WHERE k BETWEEN 101 AND 180;
INSERT INTO title_comment(id,conversation_id,owner_id,title_id,body,created_at)
SELECT gen_random_uuid(),c.id,p.owner_id,p.title_id,'Comment',p.at
FROM pick p JOIN conversation c USING (owner_id,title_id) WHERE k<=50;
INSERT INTO discussion_post(id,owner_id,body,created_at)
SELECT gen_random_uuid(),p.id,'Post',now()-random()*interval '365 days'
FROM person p, generate_series(1,20);

CREATE TEMP TABLE ent AS
SELECT row_number() OVER (PARTITION BY circle ORDER BY id) AS n,* FROM (
  SELECT id,conversation_id,created_at,'feed' AS kind,split_part(substr(owner_id,2),'m',1)::int AS circle FROM feed_item
  UNION ALL SELECT id,conversation_id,created_at,'comment',split_part(substr(owner_id,2),'m',1)::int FROM title_comment
  UNION ALL SELECT id,conversation_id,created_at,'progress',split_part(substr(owner_id,2),'m',1)::int FROM watch_progress
  UNION ALL SELECT id,conversation_id,created_at,'review',split_part(substr(owner_id,2),'m',1)::int FROM review
  UNION ALL SELECT id,NULL,created_at,'post',split_part(substr(owner_id,2),'m',1)::int FROM discussion_post
  UNION ALL SELECT id,conversation_id,created_at,'top_ten',split_part(substr(owner_id,2),'m',1)::int FROM top_ten_entry
) e;
CREATE INDEX ON ent(circle,n);
ANALYZE ent;

WITH counts AS (SELECT circle,count(*) AS total FROM ent GROUP BY circle),
picks AS (
  SELECT k.circle,1+floor(random()*k.total)::int AS n,1+floor(random()*15)::int AS author,
    now()-random()*interval '365 days' AS at
  FROM counts k, generate_series(1,12750) g
)
INSERT INTO comment(conversation_id,author_id,body,created_at,feed_item_id,title_comment_id,
  watch_progress_id,review_id,discussion_post_id,top_ten_entry_id)
SELECT e.conversation_id,'c'||p.circle||'m'||p.author,'Reply',greatest(p.at,e.created_at),
  CASE WHEN e.kind='feed' THEN e.id END,CASE WHEN e.kind='comment' THEN e.id END,
  CASE WHEN e.kind='progress' THEN e.id END,CASE WHEN e.kind='review' THEN e.id END,
  CASE WHEN e.kind='post' THEN e.id END,CASE WHEN e.kind='top_ten' THEN e.id END
FROM picks p JOIN ent e ON e.circle=p.circle AND e.n=p.n;

INSERT INTO reaction(user_id,kind,feed_item_id,title_comment_id,watch_progress_id,review_id,discussion_post_id,top_ten_entry_id)
SELECT 'c'||e.circle||'m'||m,'like',
  CASE WHEN e.kind='feed' THEN e.id END,CASE WHEN e.kind='comment' THEN e.id END,
  CASE WHEN e.kind='progress' THEN e.id END,CASE WHEN e.kind='review' THEN e.id END,
  CASE WHEN e.kind='post' THEN e.id END,CASE WHEN e.kind='top_ten' THEN e.id END
FROM ent e, generate_series(1,15) m WHERE random()<0.1;
INSERT INTO reaction(user_id,kind,comment_id)
SELECT split_part(cm.author_id,'m',1)||'m'||m,'love',cm.id
FROM comment cm, generate_series(1,15) m WHERE random()<0.05;

SET session_replication_role = origin;
`;

try {
  await migrate();
  // One connection keeps the session's temporary tables and replica mode.
  const client = await db.connect();
  try {
    await client.query(build);
    // VACUUM can't run within the multi-statement build's transaction.
    await client.query("VACUUM ANALYZE");
  } finally {
    client.release();
  }
  const { rows } = await db.query<Record<string, number>>(
    `SELECT (SELECT count(*) FROM profile) AS members,
      (SELECT count(*) FROM watch_progress) + (SELECT count(*) FROM review)
        + (SELECT count(*) FROM top_ten_entry) + (SELECT count(*) FROM feed_item)
        + (SELECT count(*) FROM title_comment)
        + (SELECT count(*) FROM discussion_post) AS entries,
      (SELECT count(*) FROM comment) AS replies,
      (SELECT count(*) FROM reaction WHERE comment_id IS NULL) AS entry_reactions,
      (SELECT count(*) FROM reaction WHERE comment_id IS NOT NULL) AS reply_reactions`,
  );
  const count = (key: string) => rows[0][key].toLocaleString("en-US");
  console.log(
    `Built ${circles} synthetic one-year ${circles === 1 ? "circle" : "circles"} in ${name}: ${count("members")} members, ${count("entries")} entries, ${count("replies")} replies, ${count("entry_reactions")} entry reactions, and ${count("reply_reactions")} reply reactions.`,
  );
} finally {
  await db.end();
}
