import type { PoolClient } from "pg";
import { AppError, db, transaction } from "./db";
import registry from "./watch-provider-registry.json";

export const streamingServices = registry
  .map((service) => ({
    id: `service:${service.key}`,
    name: service.name,
  }))
  .sort(
    (a, b) =>
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }) ||
      a.id.localeCompare(b.id),
  );
const knownServices = new Set(streamingServices.map((service) => service.id));

// A member's saved services and whether free and ad-supported options from
// any other service count toward what they can watch, which together decide
// each title's access (docs/title-availability.md#viewing-access). Both stay
// private to the member.
export type ServiceSettings = {
  serviceIds: string[];
  countFreeServices: boolean;
};

export async function serviceSettings(
  userId: string,
  client: Pick<PoolClient, "query"> = db,
): Promise<ServiceSettings> {
  const { rows } = await client.query<ServiceSettings>(
    `SELECT array(SELECT service_id FROM member_streaming_service
        WHERE user_id=$1 ORDER BY service_id) AS "serviceIds",
      coalesce((SELECT count_free_services FROM profile WHERE user_id=$1),true)
        AS "countFreeServices"`,
    [userId],
  );
  return rows[0];
}

type ServiceChoice = { serviceIds?: unknown; countFreeServices?: unknown };
// Checks the services and setting a request names, which a change does
// before it saves anything.
export function serviceChoice({
  serviceIds,
  countFreeServices,
}: ServiceChoice) {
  if (
    serviceIds !== undefined &&
    (!Array.isArray(serviceIds) ||
      serviceIds.length > streamingServices.length ||
      serviceIds.some((id) => typeof id !== "string" || !knownServices.has(id)))
  )
    throw new AppError("Choose services from the list.");
  if (countFreeServices !== undefined && typeof countFreeServices !== "boolean")
    throw new AppError("Choose whether to count free services.");
  if (serviceIds === undefined && countFreeServices === undefined)
    throw new AppError("Choose services from the list.");
}

// Saves what the request names, the saved services or whether free services
// count, and keeps the other, so installed iPhone builds that send only
// `serviceIds` leave the setting alone.
export async function saveServices(
  userId: string,
  choice: ServiceChoice,
): Promise<ServiceSettings> {
  serviceChoice(choice);
  return transaction((client) => writeServices(client, userId, choice));
}

// Saves a checked choice in the caller's transaction.
export async function writeServices(
  client: PoolClient,
  userId: string,
  { serviceIds, countFreeServices }: ServiceChoice,
) {
  if (serviceIds !== undefined) {
    await client.query(
      "DELETE FROM member_streaming_service WHERE user_id=$1",
      [userId],
    );
    await client.query(
      `INSERT INTO member_streaming_service(user_id,service_id)
      SELECT $1,unnest($2::text[])`,
      [userId, [...new Set(serviceIds as string[])]],
    );
  }
  if (countFreeServices !== undefined)
    await client.query(
      "UPDATE profile SET count_free_services=$2 WHERE user_id=$1",
      [userId, countFreeServices],
    );
  return serviceSettings(userId, client);
}
