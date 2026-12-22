import type { MemberRoute } from "./api-v1";
import {
  earlierLimit,
  oneRecommendation,
  recommendationResults,
} from "./api-v1-data";
import { titleAnswer } from "./api-v1-items";
import { fields, ref, write } from "./api-v1-writes";
import {
  addRecommendations,
  changeReason,
  dailyRecommendationLimit,
  recommendationsPerRequest,
  waitingRecommendationLimit,
  withdrawRecommendation,
} from "./recommendations";
import { recommendationReasonLimit } from "../shared";

// The member API's writes for the titles a member's own AI agent recommends
// to them (docs/data-and-access.md#recommendations, issue #935), which have
// no action in the apps. The member's answers, dismissing one and writing a
// note on it, are made only in the apps, so what the agent reads back is
// always the member's own. GET /me/recommendations is with the other reads.

const missing = "You have no recommendation with that ID.";
const reason = {
  type: ["string", "null"],
  maxLength: recommendationReasonLimit,
};
// The most bytes a request to add takes. It fits a full request whose
// reasons a JSON writer escaped whole, at 6 bytes a character, as it writes
// `\u2019`.
export const recommendationsLimit = 40_000;

const resultSchema = {
  type: "object",
  required: ["titleId", "result", "recommendation", "viewer", "earlier"],
  properties: {
    titleId: { type: "string", description: "The title ID you sent." },
    result: {
      enum: ["added", "already_waiting", "refused"],
      description:
        "Whether it was added, was already waiting and took the reason you sent, or was refused.",
    },
    code: {
      enum: [
        "DAILY_RECOMMENDATION_LIMIT_REACHED",
        "WAITING_RECOMMENDATION_LIMIT_REACHED",
        "TITLE_NOT_FOUND",
        "TITLE_UNAVAILABLE",
        "INVALID_REASON",
      ],
      description:
        "Why it was refused: a limit is reached, the ID names no movie or show, Screenr couldn't look the title up just now, or the reason can't be saved.",
    },
    error: {
      type: "string",
      description:
        "A refusal in words. For the daily limit, it says when the next can be added.",
    },
    recommendation: {
      oneOf: [ref("Recommendation"), { type: "null" }],
      description:
        "The title's waiting recommendation, or null when it has none.",
    },
    viewer: titleAnswer,
    earlier: {
      type: "array",
      description: `The title's past recommendations, newest first, at most ${earlierLimit}.`,
      items: ref("Recommendation"),
    },
  },
};

export const recommendationWrites: MemberRoute[] = [
  write({
    method: "POST",
    path: "/me/recommendations",
    operationId: "addRecommendations",
    summary: "Add recommendations",
    description: `Adds up to ${recommendationsPerRequest} titles to your recommendations, for an AI agent that recommends movies and shows to you. It takes any title, whatever your status for it or earlier answer. A title already waiting keeps its one recommendation and takes the new \`reason\`, and one you dismissed or the agent withdrew gets a new one beside the old. One notification tells you about every title added since you last read one. Screenr takes at most ${dailyRecommendationLimit} new recommendations in any 24 hours, and at most ${waitingRecommendationLimit} can wait at once. The answer is 200 with a result for each title, in the order you sent them, even when some or all are refused, so check each \`result\`. Each title that Screenr hasn't stored yet also draws on the limit for changes.`,
    body: fields(
      {
        recommendations: {
          type: "array",
          description: `1 to ${recommendationsPerRequest} titles.`,
          items: fields(
            {
              title: {
                type: "string",
                description: "The title's ID, such as `movie:603`.",
              },
              reason: {
                ...reason,
                description:
                  "Why it's for you, as plain text, or null for no reason. Without it, a title already waiting keeps the reason it has.",
              },
            },
            ["title"],
          ),
        },
      },
      ["recommendations"],
    ),
    bodyLimit: recommendationsLimit,
    errors: {
      "400": `\`recommendations\` isn't a list of 1 to ${recommendationsPerRequest} objects, each with a \`title\`.`,
    },
    response: {
      type: "object",
      required: ["results"],
      properties: { results: { type: "array", items: resultSchema } },
    },
    run: async ({ userId, body }) => ({
      results: await recommendationResults(
        userId,
        await addRecommendations(userId, body.recommendations),
      ),
    }),
  }),
  write({
    method: "PATCH",
    path: "/me/recommendations/{recommendation}",
    operationId: "updateRecommendation",
    summary: "Change a recommendation's reason",
    description:
      "Changes or removes the reason of a waiting recommendation, which counts toward no recommendation limit. A past one keeps its reason.",
    body: fields(
      {
        reason: {
          ...reason,
          description: "The new reason, as plain text, or null for none.",
        },
      },
      ["reason"],
    ),
    errors: {
      "400":
        "The reason can't be saved, or the recommendation was dismissed or withdrawn (`RECOMMENDATION_NOT_WAITING`).",
      "404": missing,
    },
    response: ref("Recommendation"),
    run: async ({ userId, path, body }) => {
      await changeReason(userId, path.recommendation, body.reason);
      return oneRecommendation(userId, path.recommendation);
    },
  }),
  write({
    method: "DELETE",
    path: "/me/recommendations/{recommendation}",
    operationId: "withdrawRecommendation",
    summary: "Withdraw a recommendation",
    description:
      "Takes a waiting recommendation out of your list. It stays among the past ones, with your note, and answers with it. One already past stays as it is.",
    errors: { "404": missing },
    response: ref("Recommendation"),
    run: async ({ userId, path }) => {
      await withdrawRecommendation(userId, path.recommendation);
      return oneRecommendation(userId, path.recommendation);
    },
  }),
];
