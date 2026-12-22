import type { Metadata } from "next";
import Link from "next/link";
import { v1Routes, type V1Route } from "../../../server/api-v1";
import {
  activityIdLimit,
  activityOverlap,
} from "../../../server/api-v1-activity";
import { defaultLimit, maximumLimit } from "../../../server/api-v1-pages";
import { recommendationsLimit } from "../../../server/api-v1-recommendations";
import {
  dailyRequestLimit,
  keyConnectionLimit,
  keyQueryLimit,
} from "../../../server/key-limits";
import { photoLimit } from "../../../server/photos";
import {
  dailyRecommendationLimit,
  waitingRecommendationLimit,
} from "../../../server/recommendations";
import { jsonLimit } from "../../../server/request-body";
import { ApiReference, limitText, wholeLists } from "./reference";

export const metadata: Metadata = { title: "API documentation · Screenr" };

const base = "https://screenr.club/api/v1";
const requestsADay = dailyRequestLimit.toLocaleString("en-US");

const routeLink = (route: V1Route) => (
  <a key={route.operationId} href={`#${route.operationId}`}>
    <code>
      {route.method} /api/v1{route.path}
    </code>
  </a>
);
const linkTo = (operationId: string) =>
  routeLink(v1Routes.find((route) => route.operationId === operationId)!);

// The member API's guides and reference, a public page like the privacy
// policy: docs/member-api.md#documentation-at-screenrclubdocsapi
// The guides follow docs/member-api.md and docs/data-and-access.md#api-keys
// through #member-api. The reference renders from the route declarations
// that build /api/v1/openapi.json, so it lists every route.
export default function ApiDocs() {
  return (
    <main className="auth-page">
      <Link href="/" className="brand">
        screenr<span>●</span>
      </Link>
      <article className="auth-card policy api-docs">
        <h1>Screenr API</h1>
        <p>
          Read and change your own Screenr data from your scripts and tools with
          a personal API key. Version 1 of the API only adds things; a change
          that could break a script would come as a new version.
        </p>
        <nav aria-label="On this page">
          <ul>
            <li>
              <a href="#getting-started">Getting started</a>
            </li>
            <li>
              <a href="#keys">Keys</a>
            </li>
            <li>
              <a href="#pagination">Pagination</a>
            </li>
            <li>
              <a href="#dates">
                <code>since</code> and <code>until</code>
              </a>
            </li>
            <li>
              <a href="#copy">Keeping a copy</a>
            </li>
            <li>
              <a href="#changes">Changing data</a>
            </li>
            <li>
              <a href="#request-limits">Request limits</a>
            </li>
            <li>
              <a href="#errors">Errors</a>
            </li>
            <li>
              <a href="#reference">Reference</a>
              <ul>
                {v1Routes.map((route) => (
                  <li key={route.operationId}>
                    <a href={`#${route.operationId}`}>
                      <code>
                        {route.method} /api/v1{route.path}
                      </code>
                    </a>
                    : {route.summary}
                  </li>
                ))}
              </ul>
            </li>
          </ul>
        </nav>

        <h2 id="getting-started">Getting started</h2>
        <ol>
          <li>
            Generate an API key under API key on the website&rsquo;s{" "}
            <Link href="/account">Account</Link> page, or in You &rarr; Settings
            in the iPhone app. Copy it right away: Screenr shows it only once.
          </li>
          <li>
            Send each request to <code>{base}</code> with your key in an{" "}
            <code>Authorization: Bearer</code> header.
          </li>
        </ol>
        <p>For example, this asks whose key it is:</p>
        <pre>
          <code>{`curl ${base}/me \\\n  -H "Authorization: Bearer $SCREENR_API_KEY"`}</code>
        </pre>
        <p>
          Responses are JSON. For scripts and tools, such as client generators,
          the <a href="/api/v1/openapi.json">OpenAPI description</a> describes
          the same endpoints as the <a href="#reference">reference</a> below.
        </p>

        <h2 id="keys">Keys</h2>
        <p>
          You have at most one key. It starts with <code>screenr_</code> and has
          51 characters in all. It can read and change everything you can in
          Screenr except your account, so keep it secret, like a password.
        </p>
        <ul>
          <li>
            <strong>Shown once:</strong> Screenr shows the whole key only right
            after making it and keeps only a one-way hash of it, so it can never
            show the key again. Settings shows the key&rsquo;s first characters,
            when you made it, and when it was last used. If you lose the key,
            rotate it.
          </li>
          <li>
            <strong>Rotating and revoking:</strong> Rotate key makes a new key
            and ends the old one at once. Revoke key ends your key at once. Keys
            don&rsquo;t expire.
          </li>
          <li>
            <strong>A recent sign-in:</strong> making or rotating a key needs a
            sign-in from the last 10 minutes, so Screenr may ask you to sign in
            again first. You can make up to 10 keys a day.
          </li>
          <li>
            <strong>An email for each key:</strong> Screenr emails you each time
            you make a key, with its first characters. If you didn&rsquo;t make
            it, revoke it in Settings.
          </li>
          <li>
            <strong>Account control stays in the apps:</strong> a key
            can&rsquo;t delete your account, make, rotate, or revoke keys, sign
            in or out, change your sign-in methods, register devices for push
            notifications, or agree to new terms. When the{" "}
            <Link href="/terms">Terms of Use</Link> change, your key&rsquo;s
            requests get 403 with code <code>TERMS_NOT_AGREED</code> until you
            agree in a Screenr app.
          </li>
          <li>
            <strong>Your answers to your agent stay in the apps:</strong> a key
            can <a href="#addRecommendations">recommend titles to you</a> and
            read what you did with each, but only you dismiss one or write a
            note on it.
          </li>
        </ul>

        <h2 id="pagination">Pagination</h2>
        <p>
          An endpoint whose reference lists a <code>cursor</code> returns its
          list a page at a time, newest first, as{" "}
          <code>{`{"items": [...], "nextCursor": "..."}`}</code>. Ask for up to{" "}
          <code>limit</code> items a page: {defaultLimit} unless you say
          otherwise, and at most {maximumLimit}. Send a page&rsquo;s{" "}
          <code>nextCursor</code> back as <code>cursor</code>, with the same{" "}
          <code>since</code> and <code>until</code>, for the next page, until{" "}
          <code>nextCursor</code> is <code>null</code> on the last page. Treat a
          cursor as opaque. Paging stays stable while new items arrive. Only{" "}
          {linkTo("listActivityIds")} goes by kind and ID instead of time, with
          up to {activityIdLimit.toLocaleString("en-US")} a page.
        </p>
        <p>
          Rankings and catalog lists answer whole, as{" "}
          <code>{`{"items": [...]}`}</code>, and take no <code>limit</code>,{" "}
          <code>cursor</code>, <code>since</code>, or <code>until</code>:{" "}
          {wholeLists.map((route, index) => (
            <span key={route.operationId}>
              {index > 0 && (index < wholeLists.length - 1 ? ", " : ", and ")}
              {routeLink(route)}
            </span>
          ))}
          . Another member&rsquo;s top 10 and friends come whole too, as the
          apps show them, unless you&rsquo;re their friend: without times, with{" "}
          <code>nextCursor</code> <code>null</code>, and with 400 for a{" "}
          <code>cursor</code>, <code>since</code>, or <code>until</code>.
        </p>

        <h2 id="dates">
          <code>since</code> and <code>until</code>
        </h2>
        <p>
          Every paged list takes <code>since</code> and <code>until</code>,
          except the two for <a href="#copy">keeping a copy</a>. They are ISO
          8601 times such as <code>2026-12-01T00:00:00Z</code>, and a list
          returns only the items created or last edited from <code>since</code>{" "}
          up to but not including <code>until</code>. An item that can be edited
          counts by its last edit, and any other by when it was made. Each item
          has <code>createdAt</code>, and <code>updatedAt</code> when it can be
          edited. Counts and read state, such as an entry&rsquo;s{" "}
          <code>commentCount</code>, an invitation&rsquo;s <code>uses</code>, or
          a notification&rsquo;s <code>read</code>, are as of the read and
          aren&rsquo;t edits, and so is a recommendation&rsquo;s{" "}
          <code>viewer</code>, your own answers to its title.
        </p>
        <p>
          The API doesn&rsquo;t report removals. An item that&rsquo;s deleted,
          or that leaves your view, as when someone unfriends or blocks you,
          just stops appearing in lists. An older item that enters your view,
          such as a new friend&rsquo;s, keeps its time, so a later{" "}
          <code>since</code> misses it. To keep an exact copy of a list, read
          the whole list again rather than only what changed, or{" "}
          <a href="#copy">keep a copy</a> of everything at once.
        </p>

        <h2 id="copy">Keeping a copy</h2>
        <p>
          A script or an AI agent can keep its own copy of what you can see and
          read only what&rsquo;s new each time. Two endpoints do this together:{" "}
          {linkTo("listActivity")} and {linkTo("listActivityIds")}. Both cover
          entries, replies, your reactions, your friendships, your Not
          interested titles, and your agent&rsquo;s recommendations. For each
          update:
        </p>
        <ol>
          <li>
            <strong>Read what&rsquo;s new.</strong> Read every page of the
            activity with the last update&rsquo;s <code>nextSince</code> as{" "}
            <code>since</code>. The first time, leave <code>since</code> out to
            read everything. Save each item under its <code>kind</code> and{" "}
            <code>id</code>, in place of any you have, and save the new{" "}
            <code>nextSince</code>. It reaches back {activityOverlap / 60_000}{" "}
            minutes before the read began, so that a change still being saved
            then isn&rsquo;t missed, and some items therefore repeat.
          </li>
          <li>
            <strong>Delete what&rsquo;s gone.</strong> Read every page of the
            IDs, and delete from your copy whatever they lack. It was deleted,
            or you can&rsquo;t see it any more, as after an unfriending or a
            block.
          </li>
          <li>
            <strong>Read what&rsquo;s missing.</strong> The IDs may name items
            your copy lacks, or has with another <code>updatedAt</code>, such as
            a new friend&rsquo;s older reviews. If so, read the activity again
            with the oldest <code>updatedAt</code> among them as{" "}
            <code>since</code>, and save its items. Keep the first step&rsquo;s{" "}
            <code>nextSince</code> for the next update.
          </li>
        </ol>
        <p>
          What an item says about other things is as of its read, and a change
          to it isn&rsquo;t an edit: its <code>commentCount</code>,{" "}
          <code>reactions</code>, <code>mentions</code>,{" "}
          <code>addressedTo</code>, and <code>viewer</code>, and the names of
          people and titles. The copy itself has the current facts for some:
          count an entry&rsquo;s replies in it, and find your own answers to a
          recommended title among your entries and Not interested titles. A
          reply may name an entry that its author has withdrawn or removed,
          which the copy lacks and {linkTo("getEntry")} still reads.
        </p>
        <p>
          With the largest <code>limit</code>, a busy year among 15 friends
          takes about 100 requests to copy, and an update about 5.
        </p>

        <h2 id="changes">Changing data</h2>
        <p>
          The <code>POST</code>, <code>PUT</code>, <code>PATCH</code>, and{" "}
          <code>DELETE</code> endpoints change your data. Each makes the change
          its action in the apps makes, with the same checks, and sends the same
          notifications, emails, and pushes. Only{" "}
          <a href="#addRecommendations">recommendations</a> have no such action:
          an AI agent makes them for you, and only you see them.
        </p>
        <ul>
          <li>
            <strong>Bodies:</strong> an endpoint that takes details reads them
            from a JSON object in the request body, at most{" "}
            {jsonLimit.toLocaleString("en-US")} bytes, or{" "}
            {recommendationsLimit.toLocaleString("en-US")} to add
            recommendations, and ignores fields its reference doesn&rsquo;t
            list. A request without a body sends no fields. A photo upload sends
            the JPEG image itself, at most {photoLimit / 1024} KB.
          </li>
          <li>
            <strong>Answers:</strong> a change answers with what it made or
            changed, in the shape a read gives it: <code>201</code> for
            something new, such as a reply, and <code>200</code> for a change. A
            change that leaves nothing to show, such as most removals or a
            report, answers <code>204</code> without a body.
          </li>
          <li>
            <strong>Several titles at once:</strong> adding recommendations
            answers <code>200</code> with a result for each title, even when it
            refuses some or all, so check each one&rsquo;s <code>result</code>.
            A refused title has a <code>code</code>. Screenr takes at most{" "}
            {dailyRecommendationLimit} new recommendations in any 24 hours (
            <code>DAILY_RECOMMENDATION_LIMIT_REACHED</code>), and at most{" "}
            {waitingRecommendationLimit} can wait at once (
            <code>WAITING_RECOMMENDATION_LIMIT_REACHED</code>). Changing a
            reason counts toward neither.
          </li>
          <li>
            <strong>Entries the apps show together:</strong> a reaction or reply
            to an entry that the apps show in one card with others, such as a
            friend&rsquo;s status and review of the same title, goes to the
            entry that holds the card, which the answer names.
          </li>
          <li>
            <strong>Busy moments:</strong> a change that waits too long on
            others answers <code>503</code> and changes nothing, so you can send
            it again.
          </li>
        </ul>

        <h2 id="request-limits">Request limits</h2>
        <p>
          Your requests draw on limits for your account, so a script that loops
          can&rsquo;t crowd out everyone else. Each limit allows a burst of
          requests, then refills at a steady rate. Your key shares the
          apps&rsquo; limits with your sessions in them, and each endpoint in
          the reference names its limit. This API&rsquo;s reads that no app
          limit covers share one: {limitText("key-reads")}. Changes share the
          apps&rsquo; limit for changes: {limitText("writes")}.
        </p>
        <p>
          Your key also has hard limits, which requests from the apps never
          count toward:
        </p>
        <ul>
          <li>
            <strong>{requestsADay} requests a day:</strong> reads and changes
            together, and a new key continues your day. The day starts at
            midnight UTC. Your key&rsquo;s answers say where it stands:{" "}
            <code>Screenr-Daily-Limit</code> is the day&rsquo;s limit, and{" "}
            <code>Screenr-Daily-Remaining</code> is what&rsquo;s left of it. A
            request past the limit gets 429 with code{" "}
            <code>DAILY_LIMIT_REACHED</code>.
          </li>
          <li>
            <strong>One request at a time:</strong> a request sent while your
            last one still runs gets 429 with code{" "}
            <code>REQUEST_IN_PROGRESS</code>. Wait for each answer before you
            send the next request.
          </li>
          <li>
            <strong>A share of the database:</strong> all keys together use at
            most {keyConnectionLimit} of its connections, so the apps stay fast.
            When other keys keep both busy, your request gets 503. A query that
            runs past {keyQueryLimit / 1000} seconds stops, and its request gets
            500.
          </li>
        </ul>
        <p>
          Each 429 and 503 has a <code>Retry-After</code> header, the whole
          seconds to wait before you try again, and doesn&rsquo;t count toward
          your day. To keep up with what changes,{" "}
          <a href="#copy">keep a copy</a> or ask for only what changed with{" "}
          <a href="#dates">since</a> and a large <code>limit</code>, rather than
          reading whole lists often.
        </p>

        <h2 id="errors">Errors</h2>
        <p>A failed request answers with its status and a JSON body:</p>
        <pre>
          <code>{`{"error": "A valid API key is required."}`}</code>
        </pre>
        <p>
          <code>error</code> is a message you can show as it is. A refusal that
          a script may handle also has a <code>code</code>, such as{" "}
          <code>TERMS_NOT_AGREED</code>.
        </p>
        <dl className="api-fields">
          <div>
            <dt>
              <code>400</code>
            </dt>
            <dd>
              A parameter is invalid, such as a <code>limit</code> out of range,
              a <code>cursor</code> that isn&rsquo;t a page&rsquo;s{" "}
              <code>nextCursor</code>, a <code>since</code> or{" "}
              <code>until</code> that isn&rsquo;t an ISO 8601 time, or a search{" "}
              <code>q</code> over 120 characters. Or a change&rsquo;s body
              isn&rsquo;t a JSON object, or it breaks a rule the apps keep, as
              for text that&rsquo;s too long.
            </dd>
          </div>
          <div>
            <dt>
              <code>401</code>
            </dt>
            <dd>
              The request has no key, or its key is malformed, revoked, or
              rotated out. The response has a{" "}
              <code>WWW-Authenticate: Bearer</code> header.
            </dd>
          </div>
          <div>
            <dt>
              <code>403</code>
            </dt>
            <dd>
              You haven&rsquo;t agreed to the current Terms of Use (
              <code>TERMS_NOT_AGREED</code>) or finished your profile in a
              Screenr app. Or the endpoint reads another member&rsquo;s list
              that only their friends can read.
            </dd>
          </div>
          <div>
            <dt>
              <code>404</code>
            </dt>
            <dd>
              No endpoint has that path, or the member, entry, reply, title,
              notification, invitation, or recommendation it names doesn&rsquo;t
              exist or isn&rsquo;t one you can see, as after a block.
            </dd>
          </div>
          <div>
            <dt>
              <code>405</code>
            </dt>
            <dd>
              The endpoint doesn&rsquo;t take that method. The{" "}
              <code>Allow</code> header lists the methods it takes.
            </dd>
          </div>
          <div>
            <dt>
              <code>413</code>
            </dt>
            <dd>
              The body is over {jsonLimit.toLocaleString("en-US")} bytes, or{" "}
              {recommendationsLimit.toLocaleString("en-US")} to add
              recommendations, or a photo over {photoLimit / 1024} KB.
            </dd>
          </div>
          <div>
            <dt>
              <code>415</code>
            </dt>
            <dd>A photo upload isn&rsquo;t a JPEG image.</dd>
          </div>
          <div>
            <dt>
              <code>429</code>
            </dt>
            <dd>
              A <a href="#request-limits">request limit</a> ran out, such as
              your day&rsquo;s (<code>DAILY_LIMIT_REACHED</code>), or your last
              request still runs (<code>REQUEST_IN_PROGRESS</code>).{" "}
              <code>Retry-After</code> gives the seconds to wait.
            </dd>
          </div>
          <div>
            <dt>
              <code>500</code>
            </dt>
            <dd>
              Something went wrong in Screenr, or a query ran past{" "}
              {keyQueryLimit / 1000} seconds. Try again, with a smaller{" "}
              <code>limit</code> for a list.
            </dd>
          </div>
          <div>
            <dt>
              <code>502</code>
            </dt>
            <dd>Screenr couldn&rsquo;t copy your Google photo. Try again.</dd>
          </div>
          <div>
            <dt>
              <code>503</code>
            </dt>
            <dd>
              Screenr was too busy with other keys&rsquo; requests or other
              changes to take yours, and changed nothing.{" "}
              <code>Retry-After</code> gives the seconds to wait.
            </dd>
          </div>
        </dl>
        <p>
          Every response has a <code>Screenr-Request-Id</code> header. You may
          name a request yourself by sending one, with 1 to 64 letters, digits,
          underscores, or hyphens. If you write to{" "}
          <Link href="/support">support</Link> about a failed request, include
          its ID.
        </p>

        <h2 id="reference">Reference</h2>
        <p>
          Every endpoint, as the{" "}
          <a href="/api/v1/openapi.json">OpenAPI description</a> describes it.
        </p>
        <ApiReference />

        <Link className="text-button" href="/">
          Back to Screenr →
        </Link>
      </article>
    </main>
  );
}
