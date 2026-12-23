"use client";
import { useState } from "react";
import { mentionPlace, type MentionCard } from "../shared";
import { entryPath, memberPath } from "../member-routes";
import { useInteractive } from "./client";
import { Avatar } from "./avatar";
import { ActivityTime } from "./activity-time";
import { Link } from "./pending-navigation";

// A mentioned-in card on the page of title `title`
// (docs/title-feed.md#mentioned-in-cards), such as "Maya mentioned Severance
// in a post", with the item's excerpt beneath. Where it mentioned the title
// links to the item where it lives: its title page, or the friends feed for
// a post without a title, at the reply for a reply. A spoiler flag covers
// the excerpt until revealed. It has no replies or reactions of its own.
export function MentionCardView({
  card,
  title,
}: {
  card: MentionCard;
  title: string;
}) {
  const interactive = useInteractive();
  const [revealed, setRevealed] = useState(false);
  const original = entryPath(
    { id: card.entryId, title_id: card.titleId },
    card.itemType === "reply" ? card.id : undefined,
  );
  return (
    <article
      className="feed-entry compact mention-card"
      id={`mention-${card.id}`}
      aria-labelledby={`mention-by-${card.id}`}
    >
      <div className="activity-card">
        <p className="activity-by" id={`mention-by-${card.id}`}>
          <Avatar
            person={{
              user_id: card.authorId,
              display_name: card.displayName,
              photo: card.photo,
            }}
          />
          <Link
            href={memberPath({ kind: "profile", username: card.username })}
            prefetch={false}
          >
            {card.displayName}
          </Link>{" "}
          <span className="muted">mentioned {title} </span>
          <Link href={original} prefetch={false}>
            {mentionPlace(card)}
          </Link>
          {/* Non-breaking spaces keep the time beside the place. */}
          <span className="muted">
            {" · "}
            <ActivityTime value={card.mentionedAt} interactive={interactive} />
          </span>
        </p>
        {card.spoiler && !revealed ? (
          <button
            className="spoiler"
            disabled={!interactive}
            onClick={() => setRevealed(true)}
          >
            Contains spoilers · Reveal excerpt
          </button>
        ) : (
          <p className="comment-body mention-card-excerpt">{card.excerpt}</p>
        )}
      </div>
    </article>
  );
}
