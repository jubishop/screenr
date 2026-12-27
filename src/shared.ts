export type Person = {
  user_id: string;
  username: string;
  display_name: string;
  // The profile photo's version for its avatar URL, or null for the initial.
  photo: string | null;
};
// A movie or show. `id` is `<kind>:<TMDB ID>`, so clients get no separate
// TMDB number; the server keeps one in the stored row.
export type Title = {
  id: string;
  kind: "movie" | "tv";
  name: string;
  overview: string;
  poster_path: string | null;
  release_date: string;
};
export type Trailer = { key: string; name: string };
// TMDB's seasons and episodes for a TV discussion post's label.
export type Season = { number: number; name: string };
export type Episode = { number: number; name: string };
// An entry in a member's profile top 10 (docs/profile-top-ten.md): the
// title's identity, public details, and rank, never the Recommend entry
// behind it. db/025-profile-top-ten.sql enforces the limit.
export type TopTenEntry = Pick<Title, "id" | "name" | "poster_path"> & {
  rank: number;
};
export const topTenLimit = 10;
export const topTenChanges = ["add", "remove", "up", "down", "move"] as const;
export type TopTenChange = (typeof topTenChanges)[number];
// What a member can do with a title and one friend in Our picks: save it to
// watch together, take it off both people's list, or mark it watched
// together, which also finishes it for the member
// (docs/watch-together.md#our-picks--2026-12-23).
export const pickChanges = ["save", "remove", "watched"] as const;
export type PickChange = (typeof pickChanges)[number];
// The friends the reader can save a title with: the last one they chose
// first, whose ID is `lastId`, or null without one, then by name.
export type PickFriends = { friends: Person[]; lastId: string | null };
export const codeLimitMessage =
  "Too many codes requested. Try again later, or continue with Google.";
// Every sign-in method refuses a suspended member with this message and
// code (docs/data-and-access.md#member-suspension). A refused web Google
// sign-in returns to the sign-in page with the code as `error`.
export const suspendedMessage =
  "Your Screenr account is suspended. To ask about it, email screenr@jubishop.com.";
export const suspendedCode = "ACCOUNT_SUSPENDED";
// The terms of use's version, which is their effective date, shown on the
// terms page (src/app/terms/page.tsx). Every member agrees to this version
// and confirms they're 18 or older before using Screenr; changing it asks
// every member to agree again (docs/data-and-access.md#terms-agreement).
export const termsVersion = "2026-12-04";
// The server refuses a member who hasn't agreed to the current terms with
// this message and code, which sends the clients to the agreement screen.
export const termsMessage = "Agree to the Terms of Use to continue.";
export const termsCode = "TERMS_NOT_AGREED";
// Setup refuses with this code when the invitation it would use isn't from
// the member the setup screen named, so the web's page reads the inviter
// again (docs/data-and-access.md#invitation-tokens).
export const invitationChangedCode = "INVITATION_CHANGED";
// Making an API key needs a sign-in in the last ten minutes. The server
// refuses an older session with this code, so the clients ask the member to
// sign in again and then make the key (docs/data-and-access.md#api-keys).
export const signInAgainCode = "SIGN_IN_AGAIN";
export const watchCategories = [
  "flatrate",
  "free",
  "ads",
  "rent",
  "buy",
] as const;
export type WatchCategory = (typeof watchCategories)[number];
export type WatchSection = {
  key: "subs" | "free";
  label: "Subs" | "Free";
  services: {
    id: string;
    name: string;
    logo_path: string | null;
  }[];
};
// A title's US viewing options, as title lists send them.
export type TitleViewing = {
  status: "ok" | "stale" | "unavailable";
  checked_at: string | null;
  sections: WatchSection[];
};
// Where to watch on a title screen. `link` is TMDB's watch page for the
// title, which only iPhone builds from before the credits moved to Settings
// still show, so it stays while the server supports them.
export type WatchAvailability = TitleViewing & { link: string | null };
// A title's US release status (docs/title-availability.md#release-status-implementation),
// which the server derives from stored TMDB dates each time it sends a
// screen. `unavailable` means the release data could not be loaded, which
// shows no label. Clients show "In theaters" when `in_theaters` is set, then
// each upcoming label, and never compute either themselves.
export type ReleaseDate = {
  kind: "theatrical" | "digital" | "premiere" | "season_premiere";
  // A US calendar date, YYYY-MM-DD, never an instant.
  date: string;
  // Such as "In theaters Nov 21", "Digital Dec 9", "Premieres Nov 4 on
  // Netflix", or "Season 3 premieres Jan 8, 2027".
  label: string;
};
export type TitleRelease = {
  status: "ok" | "unavailable";
  in_theaters: boolean;
  upcoming: ReleaseDate[];
};
// TMDB's user score (docs/title-catalog.md#tmdb-user-score-implementation),
// the average rating TMDB members give a title as a whole percentage, such as
// 73 for 7.3 out of 10. It is null when fewer than 20 members rated the title
// or TMDB's votes are missing or invalid, which shows no score. Clients show it
// on title pages only and never compute it themselves. Title lists still carry
// it for released app builds that show it on title cards.
export type TmdbScore = number | null;
// A title's US content rating (docs/title-catalog.md#content-rating-implementation),
// such as PG-13 for a movie or TV-MA for a show, or null when TMDB gives no
// usable US rating. Only title pages carry it, and clients show it as it is.
export type ContentRating = string | null;
// A service a show counts as coming to before TMDB lists it there: the one
// its premiere network belongs to, such as HBO Max for HBO, while its premiere
// is ahead or recent and that service isn't listed under Subs
// (docs/title-availability.md#viewing-access). It names no one's saved
// services, so every viewer gets it; clients show it as "Coming to HBO Max".
export type ComingService = { id: string; name: string };
// A title's Rotten Tomatoes ID (docs/title-catalog.md#rotten-tomatoes-link-implementation),
// the path of its page on Rotten Tomatoes, such as m/fight_club or
// tv/severance, or null when Wikidata records none. Only title pages carry
// it, and clients link to rottenTomatoesURL of it.
export type RottenTomatoesId = string | null;
export const rottenTomatoesURL = (id: string) =>
  `https://www.rottentomatoes.com/${id}`;
// Someone in a title page's cast and crew row
// (docs/cast-and-crew.md#cast-and-crew-row-implementation), by their TMDB
// person ID, with what they did, such as "Director, Mr. Skip". The role is
// null when TMDB names none, and the photo's path when it has none. Only title
// pages carry the people, in the row's order.
export type CreditedPerson = {
  id: number;
  name: string;
  role: string | null;
  photoPath: string | null;
};
// A movie or show on a person's page
// (docs/cast-and-crew.md#person-page-implementation), with everything the
// person did on it, such as "Director, as Mr. Skip", or null when TMDB names
// nothing.
export type FilmographyTitle = Omit<Title, "overview"> & {
  role: string | null;
  tmdb_score: TmdbScore;
};
// A person's page: who they are, by TMDB person ID, the posters in its Known
// for row, which is empty for someone with few titles, and every title, newest
// first. A department, such as Acting, a bio, or a photo that TMDB lacks is
// null.
export type Filmography = {
  person: {
    id: number;
    name: string;
    department: string | null;
    biography: string | null;
    photoPath: string | null;
  };
  knownFor: Pick<Title, "id" | "name" | "poster_path">[];
  titles: FilmographyTitle[];
};
export type ViewingTitle<T extends Title = Title> = T & {
  viewing: TitleViewing;
  release: TitleRelease;
  tmdb_score: TmdbScore;
  comingServices: ComingService[];
};
// A title in an In theaters list, which shows its release status and no
// viewing options.
export type ReleaseTitle<T extends Title = Title> = T & {
  release: TitleRelease;
  tmdb_score: TmdbScore;
};
export type ViewingAccess = "available" | "unmatched" | "unknown";
// A title in a list that shows where it streams, with the viewer's access to
// it and the services among `serviceIds` that offer it by subscription or
// free or that it is coming to, as the server decides them
// (docs/title-availability.md#viewing-access).
export type AccessTitle<T extends Title = Title> = ViewingTitle<T> & {
  access: ViewingAccess;
  matchingServiceIds: string[];
};
export type TitleSuggestion = Title & {
  // Direct friends who recommend the title, with their profile top 10 rank
  // for it: top 10 recommenders first, best rank first, then by username.
  recommended_by: (Pick<Person, "username" | "display_name"> & {
    rank: number | null;
  })[];
  wanted_by: Pick<Person, "username" | "display_name">[];
  // Direct friends Watching or Caught up.
  watching_by: Pick<Person, "username" | "display_name">[];
  second_degree_recommended: number;
  second_degree_wanted: number;
  second_degree_watching: number;
};
// A title that current direct friends recommend, for Friends recommend.
export type FriendsRecommendation = Title & {
  // Recommending friends with their profile top 10 rank for the title: top
  // 10 recommenders first, best rank first, then most recent first.
  recommended_by: (Pick<Person, "username" | "display_name"> & {
    rank: number | null;
  })[];
  // The viewer's own current status and Recommend for the title.
  viewer_status: WatchStatus | null;
  viewer_recommended: boolean;
};
// A title that the member's own AI agent recommends to them, waiting in the
// For you tab (docs/data-and-access.md#recommendations-in-find-a-title).
export type WaitingRecommendation = {
  id: string;
  title: AccessTitle;
  // The trailer that pressing its poster plays.
  trailer: Trailer | null;
  // The agent's reason and the member's note, both plain text.
  reason: string | null;
  note: string | null;
  createdAt: string;
  // Whether it was added since the member last opened the tab.
  isNew: boolean;
  // The member's own current status for the title with its last-finished
  // date (YYYY-MM-DD), Recommend, top 10 rank, and review.
  viewerStatus: WatchStatus | null;
  viewerFinishedOn: string | null;
  viewerRecommended: boolean;
  viewerTopTenRank: number | null;
  viewerReview: ViewerReview | null;
};
// One that the member dismissed or their agent withdrew, at `endedAt`.
export type PastRecommendation = Pick<
  WaitingRecommendation,
  | "id"
  | "reason"
  | "note"
  | "viewerStatus"
  | "viewerRecommended"
  | "viewerTopTenRank"
  | "viewerReview"
> & { title: Title; state: "dismissed" | "withdrawn"; endedAt: string };
export const reactionOptions = [
  { kind: "like", label: "Like", emoji: "👍" },
  { kind: "love", label: "Love", emoji: "❤️" },
  { kind: "care", label: "Care", emoji: "🥰" },
  { kind: "haha", label: "Haha", emoji: "😆" },
  { kind: "wow", label: "Wow", emoji: "😮" },
  { kind: "sad", label: "Sad", emoji: "😢" },
  { kind: "angry", label: "Angry", emoji: "😡" },
] as const;
export type ReactionKind = (typeof reactionOptions)[number]["kind"];
// Why a member reports a post, review, comment, or profile
// (docs/data-and-access.md#content-reports). db/042-content-reports.sql
// enforces the same reasons, and the iPhone app checks its list against
// ios/ScreenrKit/Fixtures/rules/report-reasons.json.
export const reportReasons = [
  { reason: "harassment", label: "Harassment or bullying" },
  { reason: "hate", label: "Hate or discrimination" },
  { reason: "sexual", label: "Sexual content" },
  { reason: "violence", label: "Violence or threats" },
  { reason: "spam", label: "Spam" },
  { reason: "other", label: "Something else" },
] as const;
export type ReportReason = (typeof reportReasons)[number]["reason"];
// What a report covers. A comment is a standalone title comment or a reply.
export type ReportKind = "post" | "comment" | "review" | "profile";
export const reportNoteLimit = 500;
// The most characters an agent's reason for a recommendation, and the
// member's note on it, may hold once trimmed (docs/for-you.md).
// db/063-recommendations.sql repeats them.
export const recommendationReasonLimit = 280;
export const recommendationNoteLimit = 500;
// The most characters a member's text may hold once trimmed: a post,
// comment, reply, or review; a display name; and a username, which also
// needs at least 3 letters, numbers, or underscores and is saved in
// lowercase. src/server/db.ts enforces them, the web's inputs share them,
// and the database's checks repeat them.
export const writingLimit = 2000;
export const displayNameLimit = 60;
export const usernameLimit = 24;
// A username in any case, as an input's pattern attribute takes it, and as
// a whole-text match.
export const usernamePattern = `[a-zA-Z0-9_]{3,${usernameLimit}}`;
export const usernameFormat = new RegExp(`^${usernamePattern}$`);
// Where a member saved a title to Want to watch, for usage telemetry.
// db/064-for-you-save-surface.sql enforces the same list.
export const saveSurfaces = [
  "friend_recommendation", // the action on a friend's active Recommend entry
  "friend_entry", // the action on any other friend's feed entry
  "friends_recommend", // the Friends recommend view
  "suggestion_recommendation", // a title page opened from a suggestion tile naming a recommending friend
  "suggestion", // a title page opened from another suggestion tile
  "title", // a title page reached any other way
  "watch_together", // a title page opened from Watch together
  "shortcut", // Siri or the Shortcuts app, through the iPhone app
  "for_you", // the For you tab, or a title page opened from it
] as const;
export type SaveSurface = (typeof saveSurfaces)[number];
// Each person has at most one current status per title. Want to watch is a
// title action; the progress statuses share one progress entry. Caught up is
// TV only. db/018-watch-statuses.sql enforces the same progress statuses.
// Not interested is private: it has no entry, and only its owner reads it
// (docs/product-brief.md#not-interested--2026-12-07).
export const progressStatuses = [
  "watching",
  "caught_up",
  "finished",
  "stopped",
] as const;
export type ProgressStatus = (typeof progressStatuses)[number];
export const watchStatuses = [
  "want_to_watch",
  ...progressStatuses,
  "not_interested",
] as const;
export type WatchStatus = (typeof watchStatuses)[number];
// A friend mentioned with @, or a title with #, in a body
// (docs/title-feed.md#mentions): the place of the friend's display name or
// the title's name in the text, as UTF-16 code-unit offsets, which
// JavaScript strings and Swift's `utf16` view both index. A body lists only
// the mentions its reader can follow; a blocked person's name stays plain
// text.
export type MemberMention = {
  type: "member";
  start: number;
  length: number;
  userId: string;
  username: string;
};
export type TitleMention = {
  type: "title";
  start: number;
  length: number;
  titleId: string;
};
export type Mention = MemberMention | TitleMention;
// A title that # suggests: one the writer has interacted with.
export type MentionTitle = Pick<
  Title,
  "id" | "kind" | "name" | "poster_path" | "release_date"
>;
// A mentioned-in card on the page of the title that an item elsewhere
// mentions (docs/title-feed.md#mentioned-in-cards). `id` is the item's: a
// title comment's, post's, or review's entry ID, or a reply's ID, whose
// entry is `entryId`. `titleId` and `titleName` name the title the item is
// about, or are null for a post, or a reply in one. `excerpt` is its text
// with mentions shown as names, cut as push excerpts are; `spoiler` covers
// it. A card shows at `mentionedAt`, when the item first mentioned the
// title. Like every new object's, its keys are camelCase
// (docs/data-and-access.md#changes-that-app-builds-depend-on).
export type MentionCard = {
  id: string;
  itemType: "comment" | "post" | "review" | "reply";
  entryId: string;
  titleId: string | null;
  titleName: string | null;
  authorId: string;
  username: string;
  displayName: string;
  photo: string | null;
  excerpt: string;
  spoiler: boolean;
  mentionedAt: string;
};
// Where a card's item mentioned the title, after "Maya mentioned Severance":
// "in a post", "in a comment on Harbor Lights", "in a reply about Harbor
// Lights", "in a reply to a post", or "in a review of Harbor Lights".
export function mentionPlace(
  card: Pick<MentionCard, "itemType" | "titleName">,
) {
  const title = card.titleName;
  if (card.itemType === "post") return "in a post";
  if (card.itemType === "reply")
    return title ? `in a reply about ${title}` : "in a reply to a post";
  if (card.itemType === "review") return `in a review of ${title}`;
  return `in a comment on ${title}`;
}
// A member's current review of a title: a whole-star rating, text, or both.
export type ViewerReview = {
  rating: number | null;
  body: string | null;
  spoiler: boolean;
  mentions: Mention[];
};
export type ReactionSummary = {
  kind: ReactionKind;
  count: number;
  reacted: boolean;
};
// A feed entry. Posts without a title have no title fields; every other
// entry belongs to a movie or show.
export type Conversation = {
  id: string;
  owner_id: string;
  title_id: string | null;
  item_type:
    | "recommended"
    | "want_to_watch"
    | "earlier"
    | "comment"
    | "progress"
    | "review"
    | "post"
    | "top_ten";
  body: string | null;
  // The friends a title comment's, review's, or post's text mentions.
  mentions: Mention[];
  spoiler: boolean;
  active: boolean;
  // Whether the entry, or the card it holds, is an active Recommend or Want
  // to watch.
  recommended: boolean;
  want_to_watch: boolean;
  // A progress entry's status and last-finished date (YYYY-MM-DD).
  status: ProgressStatus | null;
  finished_on: string | null;
  // A review's whole-star rating from 1 to 5, and whether a later save
  // changed it. A removed review has neither rating nor text.
  rating: number | null;
  edited: boolean;
  // A TV comment's optional season, or episode within that season.
  season: number | null;
  episode: number | null;
  // A top 10 entry's rank (1 to 10) from its latest add or move, and whether
  // the title entered the list within the card's actions.
  top_ten_rank: number | null;
  top_ten_added: boolean;
  viewer_want_to_watch: boolean;
  viewer_recommended: boolean;
  // The reader's own current status for the entry's title.
  viewer_status: WatchStatus | null;
  // The entry's title's rank in the reader's own top 10.
  viewer_top_ten_rank: number | null;
  // The reader's own stored last-finished date (YYYY-MM-DD) and current
  // review for the entry's title, which its status menu and review editor
  // start from.
  viewer_finished_on: string | null;
  viewer_review: ViewerReview | null;
  // The user IDs of the friends the reader's picks save the title with,
  // newest pick first.
  viewer_picks: string[];
  username: string;
  display_name: string;
  photo: string | null;
  title_name: string | null;
  poster_path: string | null;
  kind: "movie" | "tv" | null;
  release_date: string | null;
  activity_at: string;
  visible_activity: string;
  reactions: ReactionSummary[];
  // A card's other entries, when one person's close-together title actions
  // combine (docs/title-feed.md#combined-title-actions). The entry itself
  // holds the card's discussion and reactions, `activity_at` is the card's
  // newest action, `spoiler` covers a spoiler-flagged review in it, and
  // `recommended` and `want_to_watch` cover its other entries too.
  combined: CombinedEntry[];
};
// What another entry in a card contributes: its action, a progress status, a
// review's rating, text, spoiler flag, and whether it was edited, or a top 10
// entry's rank and whether it entered the list within the card's actions.
export type CombinedEntry = Pick<
  Conversation,
  | "id"
  | "item_type"
  | "status"
  | "rating"
  | "body"
  | "mentions"
  | "spoiler"
  | "edited"
  | "top_ten_rank"
  | "top_ten_added"
>;

// The author line of a progress entry, such as "Theo Park is watching" or
// "Theo Park finished". The entry shows only its own time, never the
// last-finished date. A cleared entry kept for its replies says the status is
// no longer current.
export function progressPhrase(status: ProgressStatus, active: boolean) {
  if (!active) return "removed their watch status";
  return status === "watching"
    ? "is watching"
    : status === "caught_up"
      ? "is caught up"
      : status === "finished"
        ? "finished"
        : "stopped watching";
}

// The author line of a review entry: "reviewed" with text, "rated" with only
// stars. A removed review kept for its replies says so.
export function reviewPhrase(item: Pick<Conversation, "active" | "body">) {
  return !item.active
    ? "removed their review"
    : item.body
      ? "reviewed"
      : "rated";
}

// The author line of a top 10 entry, such as "added it to their top 10 at #3"
// or "moved it to #1 in their top 10". Notifications name the title in place
// of "it". A withdrawn entry kept for its replies says it was removed.
export function topTenPhrase(
  rank: number | null,
  added: boolean,
  active: boolean,
  target = "it",
) {
  if (!active) return `removed ${target} from their top 10`;
  if (rank === null) return "shared an update";
  return added
    ? `added ${target} to their top 10 at #${rank}`
    : `moved ${target} to #${rank} in their top 10`;
}

// The order a card names its actions in: status, review, Recommend or Want to
// watch, then top 10. The server lists a card's entries in this order too.
export const cardOrder: Partial<Record<Conversation["item_type"], number>> = {
  progress: 0,
  review: 1,
  recommended: 2,
  want_to_watch: 2,
  top_ten: 3,
};

// The actions of a card that combines one person's close-together active
// entries for a title, joined like a sentence in the card's order, such as
// "finished, reviewed, and recommends" or "recommends and added it to their
// top 10 at #3" (docs/title-feed.md#combined-title-actions). Friend activity
// notifications pass `title` so a top 10 phrase names the title in place of
// "it".
export function actionsPhrase(
  entries: Pick<
    CombinedEntry,
    "item_type" | "status" | "body" | "top_ten_rank" | "top_ten_added"
  >[],
  title?: string | null,
) {
  const phrases = [...entries]
    .sort((a, b) => cardOrder[a.item_type]! - cardOrder[b.item_type]!)
    .map((entry) =>
      entry.item_type === "progress"
        ? progressPhrase(entry.status!, true)
        : entry.item_type === "review"
          ? reviewPhrase({ active: true, body: entry.body })
          : entry.item_type === "recommended"
            ? "recommends"
            : entry.item_type === "top_ten"
              ? topTenPhrase(
                  entry.top_ten_rank,
                  entry.top_ten_added,
                  true,
                  title || "it",
                )
              : "wants to watch",
    );
  return phrases.length > 2
    ? `${phrases.slice(0, -1).join(", ")}, and ${phrases.at(-1)}`
    : phrases.join(" and ");
}

export type Comment = {
  id: string;
  author_id: string | null;
  username: string | null;
  display_name: string | null;
  photo: string | null;
  body: string;
  mentions: Mention[];
  spoiler: boolean;
  root_id: string | null;
  addressed_username: string | null;
  removed: boolean;
  unavailable: boolean;
  created_at: string;
  reactions: ReactionSummary[];
};
export type Thread = { conversation: Conversation; comments: Comment[] };
// A friend's active Recommend or Want to watch entry on a title page, with
// the title's rank in that friend's top 10 for a Recommend.
export type FriendAction = Pick<Person, "user_id" | "display_name"> & {
  item: string;
  rank: number | null;
};
export type FriendActivity = {
  recommended: FriendAction[];
  want_to_watch: FriendAction[];
};

export type FeedItem = Conversation & { comments: Comment[] };
