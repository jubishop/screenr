import { reportReasons } from "../src/shared";
import type { ReviewList } from "./review-reports";

// The private page that bin/reports opens for the owner: each open report with
// what its reporter saw, then the suspended members, numbered as the command
// prints them. What members wrote is untrusted, so JSX escapes everything, the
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

const policy =
  "default-src 'none'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

// JSX escapes this too, so it can't hold a quote, `&`, `<`, or `>`.
const styles = `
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
`;

const Person = ({
  who,
}: {
  who: { display_name: string; username: string };
}) => (
  <>
    <bdi>{who.display_name}</bdi> <span className="muted">@{who.username}</span>
  </>
);

type Report = ReviewList["reports"][number];

// What the reporter saw.
const Seen = ({ report }: { report: Report }) =>
  report.kind === "profile" ? (
    <>
      {report.photo ? (
        <img src={report.photo} width="96" height="96" alt="Reported photo" />
      ) : (
        <p className="muted">No photo.</p>
      )}
      <p>
        <strong>Display name:</strong> <bdi>{report.display_name}</bdi>
      </p>
    </>
  ) : (
    <>
      {report.title_name && (
        <p className="muted">
          About <bdi>{report.title_name}</bdi>
        </p>
      )}
      {report.rating != null && (
        <p>
          {"★".repeat(report.rating)}
          {"☆".repeat(5 - report.rating)} {report.rating} of 5
        </p>
      )}
      {report.body && (
        <p className="text">
          <bdi>{report.body}</bdi>
        </p>
      )}
    </>
  );

const ReportCard = ({ report, number }: { report: Report; number: number }) => (
  <article>
    <h3>
      {number}. {kindNames[report.kind]} by <Person who={report.author} />
    </h3>
    <p className="muted">
      Reported by <Person who={report.reporter} /> ·{" "}
      {shownTime(report.created_at)}
    </p>
    <p>
      <strong>Reason:</strong> {reasonLabels[report.reason] ?? report.reason}
    </p>
    {report.note && (
      <p className="text">
        <strong>Note:</strong> <bdi>{report.note}</bdi>
      </p>
    )}
    <div className="seen">
      <Seen report={report} />
    </div>
    {report.gone && <p className="muted">Its author has since deleted it.</p>}
    {report.author.suspended && (
      <p>
        <strong>The author is suspended.</strong>
      </p>
    )}
    <p className="id">
      Report {report.id}
      <br />
      Author {report.author.user_id}
    </p>
  </article>
);

const MemberCard = ({
  member,
  number,
}: {
  member: ReviewList["suspended"][number];
  number: number;
}) => (
  <article>
    <h3>
      {number}. <Person who={member} />
    </h3>
    <p className="muted">Suspended {shownTime(member.suspended_at)}</p>
    <p className="id">Member {member.user_id}</p>
  </article>
);

const Page = ({
  list: { reports, suspended },
  deleted,
}: {
  list: ReviewList;
  deleted: Date;
}) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta http-equiv="Content-Security-Policy" content={policy} />
      <meta name="viewport" content="width=device-width" />
      <title>Reports · Screenr</title>
      <style>{styles}</style>
    </head>
    <body>
      <h1>Reports</h1>
      <p>
        Tell the agent which action to take on each: <strong>Remove</strong>{" "}
        hides the item from everyone, its author included, and resolves every
        open report of it; for a profile, it removes the photo and display name.{" "}
        <strong>Dismiss</strong> resolves only that report.{" "}
        <strong>Suspend</strong> signs the author out everywhere and hides
        everything they wrote until you lift it, and leaves the report open.
      </p>
      <p className="muted">
        This page deletes itself around {shownTime(deleted.toISOString())}.
      </p>
      <h2>Open reports</h2>
      <p className="muted">Newest first. Act on each within 24 hours.</p>
      {reports.length ? (
        reports.map((report, index) => (
          <ReportCard report={report} number={index + 1} />
        ))
      ) : (
        <p>No open reports.</p>
      )}
      <h2>Suspended members</h2>
      <p className="muted">
        Most recently suspended first. <strong>Lift</strong> restores the member
        and everything they wrote.
      </p>
      {suspended.length ? (
        suspended.map((member, index) => (
          <MemberCard member={member} number={index + 1} />
        ))
      ) : (
        <p>No suspended members.</p>
      )}
    </body>
  </html>
);

export const reportsPage = (list: ReviewList, deleted: Date) =>
  `<!DOCTYPE html>${(<Page list={list} deleted={deleted} />)}`;
