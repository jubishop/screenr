import type { ComingService, WatchCategory, WatchSection } from "../shared";
import registry from "./watch-provider-registry.json";

// TMDB's US providers for a title by viewing category, rentals and purchases
// included, as the availability cache keeps them. Only the server reads
// them, to build the sections that clients show.
export type WatchProvider = {
  provider_id: number;
  provider_name: string;
  logo_path: string | null;
};
export type WatchProviders = Partial<Record<WatchCategory, WatchProvider[]>>;

const english = new Intl.Collator("en", { sensitivity: "base" });
const byIdentity = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const byName = (a: string, b: string) =>
  english.compare(a, b) || byIdentity(a, b);
const safeLogo = (path: string | null) =>
  path && /^\/[a-zA-Z0-9._-]+$/.test(path) ? path : null;
const members = new Map(
  registry.flatMap((service) =>
    service.members.map((member) => [member.id, service] as const),
  ),
);
// The service each mapped TMDB network belongs to, such as HBO to HBO Max.
const networks = new Map(
  registry.flatMap((service) =>
    (service.networks ?? []).map((network) => [network.id, service] as const),
  ),
);

// The TMDB provider categories behind each viewing section: a subscription
// lists a title under Subs, and a free or ad-supported option under Free.
// The viewer's access to a title (title-viewing.ts) reads the same
// categories, from these sections and from stored options.
export const sectionCategories = {
  subs: ["flatrate"],
  free: ["free", "ads"],
} as const satisfies Record<WatchSection["key"], readonly WatchCategory[]>;

// The TMDB providers that count as the given saved services, each a
// `service:<key>`, such as Netflix's own provider and its other listings.
// A subscription or free option from one of them puts a title on the
// viewer's services.
export function serviceProviders(serviceIds: string[]): number[] {
  return registry
    .filter((service) => serviceIds.includes(`service:${service.key}`))
    .flatMap((service) => service.members.map((member) => member.id));
}

// The TMDB networks whose upcoming shows count as on the given saved
// services (docs/title-availability.md#upcoming-shows-count-on-their-networks-service--2026-12-07).
export function serviceNetworks(serviceIds: string[]): number[] {
  return registry
    .filter((service) => serviceIds.includes(`service:${service.key}`))
    .flatMap((service) =>
      (service.networks ?? []).map((network) => network.id),
    );
}

// The service a show's premiere network belongs to, as a list item's coming
// services name it, or none when the network maps to no service.
export function networkServices(networkId: number | null): ComingService[] {
  const service = networkId === null ? undefined : networks.get(networkId);
  return service ? [{ id: `service:${service.key}`, name: service.name }] : [];
}

// Used for every cache result, including old rows. Registry metadata never
// creates an offer: only members reported in this section affect availability.
export function watchSections(providers: WatchProviders): WatchSection[] {
  const sections: WatchSection[] = [];
  for (const [key, label] of [
    ["subs", "Subs"],
    ["free", "Free"],
  ] as const) {
    const categories = sectionCategories[key];
    const groups = new Map<string, WatchProvider[]>();
    for (const category of categories) {
      for (const provider of providers[category] ?? []) {
        const service = members.get(provider.provider_id);
        const id = service
          ? `service:${service.key}`
          : `provider:${provider.provider_id}`;
        const group = groups.get(id) ?? [];
        group.push(provider);
        groups.set(id, group);
      }
    }
    const services = [...groups]
      .map(([id, offers]) => {
        // Stable choices even when TMDB changes order or repeats an ID across
        // free and ads with different names/logos. Prefer any safe logo to none.
        offers.sort(
          (a, b) =>
            a.provider_id - b.provider_id ||
            byName(a.provider_name, b.provider_name) ||
            byIdentity(
              safeLogo(a.logo_path) ?? "~",
              safeLogo(b.logo_path) ?? "~",
            ),
        );
        const service = members.get(offers[0].provider_id);
        return {
          id,
          name: service?.name ?? offers[0].provider_name,
          logo_path:
            safeLogo(service?.logo_path ?? null) ??
            offers.map((offer) => safeLogo(offer.logo_path)).find(Boolean) ??
            null,
        };
      })
      .sort(
        (a, b) => english.compare(a.name, b.name) || byIdentity(a.id, b.id),
      );
    if (services.length) sections.push({ key, label, services });
  }
  return sections;
}
