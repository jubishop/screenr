"use client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Episode, Season } from "../shared";
import { api, read, useInteractive } from "./client";
import { sentMentions } from "../mention-drafts";
import {
  closeComposer,
  CommentComposer,
  emptyCommentDraft,
  type CommentDraft,
} from "./comment-composer";

type Draft = CommentDraft & { season: number | null; episode: number | null };
const emptyDraft: Draft = {
  ...emptyCommentDraft,
  season: null,
  episode: null,
};

// Start a conversation sits on a heading row and opens the composer beneath
// the heading. On a title page the post is about that title, and a TV post
// can name a season or episode. On the friends feed (`title` null) the post
// has no title.
export function StartConversation({
  title,
  available,
  refresh,
}: {
  title: { id: string; kind: "movie" | "tv" } | null;
  // False while a failed read hides the page. The draft stays for later.
  available: boolean;
  refresh: () => Promise<void>;
}) {
  const interactive = useInteractive();
  const [draft, setDraft] = useState(emptyDraft);
  // The draft as last shown, so a post can tell whether the member changed it
  // while it saved.
  const shownDraft = useRef(draft);
  useLayoutEffect(() => {
    shownDraft.current = draft;
  });
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const area = useRef<HTMLTextAreaElement>(null);
  const lists = useEpisodeLists(
    open && title?.kind === "tv" ? title.id : null,
    draft.season,
  );
  useEffect(() => {
    if (open) area.current?.focus();
  }, [open]);
  if (!available) return null;
  const id = title ? "title-comment" : "discussion-post";
  const close = () => closeComposer(id, `${id}-action`, () => setOpen(false));
  async function post(event: React.SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const { body, spoiler, season, episode } = draft;
      const mentions = sentMentions(draft.mentions);
      if (title)
        await api("title-comment", {
          title: title.id,
          body,
          spoiler,
          season,
          episode,
          mentions,
        });
      else await api("discussion-post", { body, spoiler, mentions });
      // A draft the member changed while it saved keeps its newer text, and
      // the composer stays open.
      if (shownDraft.current === draft) {
        setDraft((current) => (current === draft ? emptyDraft : current));
        close();
      }
      await refresh();
    } catch (error) {
      setError((error as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const start = (
    <button
      type="button"
      id={`${id}-action`}
      className="text-button"
      disabled={!interactive}
      aria-expanded={open}
      aria-controls={`${id}-form`}
      onClick={() => {
        setOpen(true);
        if (open) area.current?.focus();
      }}
    >
      Start a conversation
    </button>
  );
  return (
    <>
      {title ? (
        <div className="section-heading title-feed-heading">
          <h2>Around this title</h2>
          {start}
        </div>
      ) : (
        <div className="page-heading heading-row feed-heading">
          <h1 className="page-title">Your circle</h1>
          {start}
        </div>
      )}
      {open && (
        <section className="title-comment-composer">
          <CommentComposer
            id={id}
            conversation={null}
            inputRef={area}
            interactive={interactive}
            label={title ? "New title comment" : "New post"}
            fieldLabel={title ? "Your comment" : "Your post"}
            submitLabel={title ? "Post comment" : "Post"}
            draft={draft}
            onChange={(change) =>
              setDraft((current) => ({ ...current, ...change }))
            }
            onSubmit={post}
            onCancel={close}
            busy={busy}
            error={error}
          >
            <p className="small muted">
              {title
                ? "Post a comment about this title."
                : "Post without choosing a movie or show."}{" "}
              Only you and your friends can see it.
            </p>
            {title?.kind === "tv" && (
              <EpisodeLabel
                id={id}
                interactive={interactive}
                seasons={lists.seasons}
                episodes={
                  draft.season === null
                    ? undefined
                    : lists.episodes[draft.season]
                }
                season={draft.season}
                episode={draft.episode}
                onChange={(change) =>
                  setDraft((current) => ({ ...current, ...change }))
                }
              />
            )}
          </CommentComposer>
        </section>
      )}
    </>
  );
}

// TMDB's seasons for `titleId`, once the composer opens, and the episodes of
// each chosen season. Undefined while loading, null when unavailable. Lists
// stay loaded while the composer closes and reopens. A list that failed loads
// again when the composer reopens, or for episodes, when its season is chosen
// again.
function useEpisodeLists(titleId: string | null, season: number | null) {
  const [seasons, setSeasons] = useState<Season[] | null>();
  const [episodes, setEpisodes] = useState<Record<number, Episode[] | null>>(
    {},
  );
  // What the composer last asked for, to notice it reopening or a season
  // being chosen again.
  const [asked, setAsked] = useState({ titleId, season });
  if (asked.titleId !== titleId || asked.season !== season) {
    setAsked({ titleId, season });
    const reopened = !!titleId && !asked.titleId;
    if (reopened && seasons === null) setSeasons(undefined);
    const retried = Object.keys(episodes)
      .map(Number)
      .filter(
        (number) =>
          episodes[number] === null &&
          !!titleId &&
          (reopened || number === season),
      );
    if (retried.length)
      setEpisodes(
        Object.fromEntries(
          Object.entries(episodes).filter(
            ([number]) => !retried.includes(Number(number)),
          ),
        ),
      );
  }
  useEffect(() => {
    if (!titleId || seasons !== undefined) return;
    let current = true;
    read("seasons", { title: titleId })
      .then((result) => result.seasons)
      .catch(() => null)
      .then((list) => {
        if (current) setSeasons(list);
      });
    return () => {
      current = false;
    };
  }, [titleId, seasons]);
  useEffect(() => {
    if (!titleId || season === null || season in episodes) return;
    let current = true;
    read("episodes", { title: titleId, season: String(season) })
      .then((result) => result.episodes)
      .catch(() => null)
      .then((list) => {
        if (current) setEpisodes((loaded) => ({ ...loaded, [season]: list }));
      });
    return () => {
      current = false;
    };
  }, [titleId, season, episodes]);
  return { seasons, episodes };
}

// Optional Season and Episode pickers. Episode names appear only here; the
// post's label reads "Season 2" or "Season 2, Episode 4".
function EpisodeLabel({
  id,
  interactive,
  seasons,
  episodes,
  season,
  episode,
  onChange,
}: {
  id: string;
  interactive: boolean;
  seasons: Season[] | null | undefined;
  episodes: Episode[] | null | undefined;
  season: number | null;
  episode: number | null;
  onChange: (change: Partial<Pick<Draft, "season" | "episode">>) => void;
}) {
  if (seasons === null)
    return (
      <p className="small muted">
        Seasons are unavailable right now, so this comment will have no season
        label.
      </p>
    );
  if (seasons?.length === 0) return null;
  const number = (value: string) => (value ? Number(value) : null);
  return (
    <div className="episode-label">
      <div>
        <label htmlFor={`${id}-season`}>Season</label>
        <select
          id={`${id}-season`}
          value={season ?? ""}
          disabled={!interactive || !seasons}
          onChange={(event) =>
            onChange({ season: number(event.target.value), episode: null })
          }
        >
          <option value="">{seasons ? "No season" : "Loading seasons…"}</option>
          {seasons?.map((option) => (
            <option key={option.number} value={option.number}>
              {option.name === `Season ${option.number}`
                ? option.name
                : `Season ${option.number} · ${option.name}`}
            </option>
          ))}
        </select>
      </div>
      {season !== null && (
        <div>
          <label htmlFor={`${id}-episode`}>Episode</label>
          <select
            id={`${id}-episode`}
            value={episode ?? ""}
            disabled={!interactive || !episodes}
            onChange={(event) =>
              onChange({ episode: number(event.target.value) })
            }
          >
            <option value="">
              {episodes === undefined
                ? "Loading episodes…"
                : episodes === null
                  ? "Episodes unavailable"
                  : "Whole season"}
            </option>
            {episodes?.map((option) => (
              <option key={option.number} value={option.number}>
                {`Episode ${option.number}${option.name ? ` · ${option.name}` : ""}`}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
