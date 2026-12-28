import { reportReasons } from "../src/shared";
import type { ReviewList } from "./review-reports";

// The private page that bin/reports opens for the owner: each open report with
// what its reporter saw, then the suspended members, numbered as the command
// prints them. What members wrote is untrusted, so everything is escaped, the
// page's policy lets it load and run nothing, and each piece of their text
// keeps its writing direction to itself.

export const kindNames = {
  post: "Post",
  comment: "Comment",
  review: "Review",
  profile: "Profile",
} as const;
export const reasonLabels: Record<string, string> = Object.fromEntries(
  reportReasons.map(({ reason, label }) => [reason, label]),
);

export const shownTime = (value: string) =>
  new Date(value).toLocaleString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

const escaped = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) => `&#${character.codePointAt(0)!.toString()};`,
  );
const words = (value: string | null) => `<bdi>${escaped(value ?? "")}</bdi>`;
const person = (who: { display_name: string; username: string }) =>
  `${words(who.display_name)} <span class="muted">@${escaped(who.username)}</span>`;

function reportCard(report: ReviewList["reports"][number], index: number) {
  const { author, rating } = report;
  const seen =
    report.kind === "profile"
      ? [
          report.photo
            ? `<img src="${escaped(report.photo)}" width="96" height="96" alt="Reported photo">`
            : '<p class="muted">No photo.</p>',
          `<p><strong>Display name:</strong> ${words(report.display_name)}</p>`,
        ]
      : [
          report.title_name &&
            `<p class="muted">About ${words(report.title_name)}</p>`,
          rating != null &&
            `<p>${"★".repeat(rating)}${"☆".repeat(5 - rating)} ${rating} of 5</p>`,
          report.body && `<p class="text">${words(report.body)}</p>`,
        ];
  return `<article>
<h3>${index + 1}. ${kindNames[report.kind]} by ${person(author)}</h3>
<p class="muted">Reported by ${person(report.reporter)} · ${escaped(shownTime(report.created_at))}</p>
<p><strong>Reason:</strong> ${escaped(reasonLabels[report.reason] ?? report.reason)}</p>
${report.note ? `<p class="text"><strong>Note:</strong> ${words(report.note)}</p>` : ""}
<div class="seen">${seen.filter(Boolean).join("\n")}</div>
${report.gone ? '<p class="muted">Its author has since deleted it.</p>' : ""}
${author.suspended ? "<p><strong>The author is suspended.</strong></p>" : ""}
<p class="id">Report ${escaped(report.id)}<br>Author ${escaped(author.user_id)}</p>
</article>`;
}

const memberRow = (member: ReviewList["suspended"][number], index: number) =>
  `<article>
<h3>${index + 1}. ${person(member)}</h3>
<p class="muted">Suspended ${escaped(shownTime(member.suspended_at))}</p>
<p class="id">Member ${escaped(member.user_id)}</p>
</article>`;

export const reportsPage = (
  { reports, suspended }: ReviewList,
  deleted: Date,
) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width">
<title>Reports · Screenr</title>
<style>
:root { color-scheme: light dark; font: 16px/1.5 system-ui, sans-serif; }
body { max-width: 42rem; margin: 2rem auto; padding: 0 1rem; }
article { border: 1px solid #8886; border-radius: 12px; padding: 1rem; margin: 1rem 0; }
h1, h3, p { margin: 0 0 .5rem; }
h2 { margin: 2rem 0 .5rem; }
img { border-radius: 50%; object-fit: cover; }
.muted { opacity: .7; }
.text { white-space: pre-wrap; overflow-wrap: anywhere; }
.seen { border-left: 3px solid #8886; padding-left: 1rem; margin: 1rem 0; }
.id { font: 12px/1.5 ui-monospace, monospace; opacity: .7; margin: 0; }
</style>
</head>
<body>
<h1>Reports</h1>
<p>Tell the agent which action to take on each: <strong>Remove</strong> hides the item from everyone, its author included, and resolves every open report of it; for a profile, it removes the photo and display name. <strong>Dismiss</strong> resolves only that report. <strong>Suspend</strong> signs the author out everywhere and hides everything they wrote until you lift it, and leaves the report open.</p>
<p class="muted">This page deletes itself around ${escaped(shownTime(deleted.toISOString()))}.</p>
<h2>Open reports</h2>
<p class="muted">Newest first. Act on each within 24 hours.</p>
${reports.map(reportCard).join("\n") || "<p>No open reports.</p>"}
<h2>Suspended members</h2>
<p class="muted">Most recently suspended first. <strong>Lift</strong> restores the member and everything they wrote.</p>
${suspended.map(memberRow).join("\n") || "<p>No suspended members.</p>"}
</body>
</html>
`;
