import { AppError } from "./db";

// The member API's lists (docs/member-api.md#pagination-and-dates,
// docs/data-and-access.md#member-api-reads): each returns the items created or
// last edited from `since` up to `until`, newest first, a page of `limit`
// at a time. An item counts by its `updatedAt` when it can be edited, else by
// its `createdAt`; both are whole milliseconds, so a time a script read back
// selects exactly the items it names. Items with the same time follow their
// key's byte order, so the opaque cursor, which names the last item sent,
// stays stable while newer items arrive.

export const defaultLimit = 50;
export const maximumLimit = 200;

export type Page = {
  limit: number;
  since: Date | null;
  until: Date | null;
  // The time and key of the last item the previous page sent.
  after: { at: Date; key: string } | null;
};

// An ISO 8601 date, or a date and time with a UTC offset, which JavaScript
// reads the same in every time zone.
const isoTime =
  /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,9})?)?(Z|[+-]\d{2}:\d{2}))?$/;
function time(query: URLSearchParams, name: string) {
  const value = query.get(name);
  if (value === null || value === "") return null;
  const at = isoTime.test(value) ? new Date(value) : null;
  // JavaScript reads February 30 as March 2.
  const day = new Date(`${value.slice(0, 10)}T00:00:00Z`);
  if (
    !at ||
    Number.isNaN(at.getTime()) ||
    Number.isNaN(day.getTime()) ||
    day.toISOString().slice(0, 10) !== value.slice(0, 10)
  )
    throw new AppError(
      `Give ${name} as an ISO 8601 time, such as 2026-12-01T00:00:00Z.`,
      400,
    );
  return at;
}

const cursorFormat = /^[A-Za-z0-9_-]{1,400}$/;
function encodeCursor(at: Date, key: string) {
  return Buffer.from(JSON.stringify([at.toISOString(), key])).toString(
    "base64url",
  );
}
function decodeCursor(cursor: string) {
  const invalid = () =>
    new AppError("Invalid cursor. Use the nextCursor of a page.", 400);
  if (!cursorFormat.test(cursor)) throw invalid();
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(cursor, "base64url").toString());
  } catch {
    throw invalid();
  }
  if (
    !Array.isArray(value) ||
    value.length !== 2 ||
    typeof value[0] !== "string" ||
    typeof value[1] !== "string"
  )
    throw invalid();
  const at = new Date(value[0]);
  if (Number.isNaN(at.getTime())) throw invalid();
  return { at, key: value[1] };
}

// The page a list request names in its query.
export function readPage(query: URLSearchParams): Page {
  const limitText = query.get("limit");
  const limit = limitText === null ? defaultLimit : Number(limitText);
  if (!/^\d+$/.test(limitText ?? "1") || limit < 1 || limit > maximumLimit)
    throw new AppError(
      `Give limit as a whole number from 1 to ${maximumLimit}.`,
      400,
    );
  const cursor = query.get("cursor");
  return {
    limit,
    since: time(query, "since"),
    until: time(query, "until"),
    after: cursor ? decodeCursor(cursor) : null,
  };
}

// A page's SQL over rows whose time is the timestamptz expression `at`, in
// whole milliseconds, and whose key is the text expression `key`: `where`,
// its window and cursor, with its parameters numbered from `first`,
// `order`, and `limit`, one more than the page holds, to learn whether
// another follows.
export function pageSql(page: Page, at: string, key: string, first: number) {
  const [since, until, afterAt, afterKey] = [0, 1, 2, 3].map(
    (offset) => `$${first + offset}`,
  );
  return {
    where: `(${since}::timestamptz IS NULL OR ${at}>=${since}::timestamptz)
      AND (${until}::timestamptz IS NULL OR ${at}<${until}::timestamptz)
      AND (${afterAt}::timestamptz IS NULL OR ${at}<${afterAt}::timestamptz
        OR (${at}=${afterAt}::timestamptz AND ${key} COLLATE "C"<${afterKey}::text))`,
    order: `${at} DESC,${key} COLLATE "C" DESC`,
    limit: `LIMIT ${page.limit + 1}`,
    params: [
      page.since,
      page.until,
      page.after?.at ?? null,
      page.after?.key ?? null,
    ],
  };
}

// The response for `rows`, a page read with pageSql or pagedItems, with each
// row's `at` and `key`.
export function pageOf<Row extends { at: Date; key: string }, Item>(
  page: Page,
  rows: Row[],
  item: (row: Row) => Item,
) {
  const shown = rows.slice(0, page.limit);
  const last = shown.at(-1);
  return {
    items: shown.map(item),
    nextCursor:
      rows.length > page.limit && last ? encodeCursor(last.at, last.key) : null,
  };
}

// A page of a list read whole, for lists the apps read whole, such as
// invitations and a title's mentions, with the same window, order, and
// cursor as pageSql.
export function pagedItems<Row extends { at: Date; key: string }>(
  page: Page,
  rows: Row[],
): Row[] {
  const before = (a: { at: Date; key: string }, b: { at: Date; key: string }) =>
    a.at.getTime() < b.at.getTime() ||
    (a.at.getTime() === b.at.getTime() && a.key < b.key);
  return rows
    .filter(
      (row) =>
        (!page.since || row.at >= page.since) &&
        (!page.until || row.at < page.until) &&
        (!page.after || before(row, page.after)),
    )
    .sort((a, b) => (before(a, b) ? 1 : before(b, a) ? -1 : 0))
    .slice(0, page.limit + 1);
}

// Schemas and parameters the OpenAPI description shares.
export const pageParameters = [
  {
    name: "limit",
    in: "query",
    description: `How many items a page holds, from 1 to ${maximumLimit}.`,
    schema: {
      type: "integer",
      minimum: 1,
      maximum: maximumLimit,
      default: defaultLimit,
    },
  },
  {
    name: "cursor",
    in: "query",
    description:
      "The `nextCursor` of the previous page, to read the page after it. Leave it out for the first page.",
    schema: { type: "string" },
  },
  {
    name: "since",
    in: "query",
    description:
      "An ISO 8601 time, such as `2026-12-01T00:00:00Z`: only items created or last edited at or after it. A time needs `Z` or an offset; a date alone means midnight UTC.",
    schema: { type: "string", format: "date-time" },
  },
  {
    name: "until",
    in: "query",
    description:
      "An ISO 8601 time: only items created or last edited before it.",
    schema: { type: "string", format: "date-time" },
  },
];

// A page of `item`s.
export const pageSchema = (item: Record<string, unknown>) => ({
  type: "object",
  required: ["items", "nextCursor"],
  properties: {
    items: { type: "array", items: item },
    nextCursor: {
      type: ["string", "null"],
      description:
        "Pass it as `cursor` to read the next page, with the same `since` and `until`. It is null on the last page.",
    },
  },
});
