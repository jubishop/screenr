import { db } from "./database-fixture";

// Adds waiting recommendations of stored titles from the member's AI agent,
// in order. Specs can't import src/server/recommendations.ts, which reads a
// JSON module that Playwright doesn't load; tests/app/recommendations.test.ts
// covers its rules.
export async function agentRecommends(
  member: string,
  ...recommendations: { title: string; reason?: string }[]
) {
  for (const { title, reason } of recommendations)
    await db.query(
      "INSERT INTO recommendation(user_id,title_id,source,reason) VALUES($1,$2,'agent',$3)",
      [member, title, reason ?? null],
    );
}
