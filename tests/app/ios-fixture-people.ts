// The people whose pages the iPhone fixture cases read
// (docs/testing.md#iphone-api-fixtures), as the TMDB stand-in in
// ios-fixture-world.ts answers for them. Some also have a place in the cast
// and crew of a title there.

// A title of someone's that isn't in the stand-in's catalog, so neither search
// nor a title page finds it.
type OtherTitle = {
  id: string;
  name: string;
  // Empty when TMDB has no date.
  released: string;
  poster: string | null;
  // TMDB's average rating out of 10 and its number of votes.
  votes?: [average: number, count: number];
};
// A title in the catalog, by its ID, or another one.
type Credited = string | OtherTitle;
export type PersonDetails = {
  id: number;
  name: string;
  photo: string | null;
  department: string | null;
  biography: string;
  // A movie part's place in the billing, or how many of a show's episodes they
  // are in.
  cast: {
    title: Credited;
    character: string;
    order?: number;
    episodes?: number;
  }[];
  directed: Credited[];
};

const other = (
  id: string,
  name: string,
  released: string,
  votes?: OtherTitle["votes"],
): OtherTitle => ({
  id,
  name,
  released,
  poster: `/${name.toLowerCase().replace(/[^a-z]+/g, "-")}.jpg`,
  votes,
});
const understudies = other(
  "movie:402",
  "Understudies",
  "2025-10-17",
  [6.84, 1204],
);

export const people: PersonDetails[] = [
  {
    id: 9002,
    name: "Katarina Wintersteiger",
    photo: "/katarina-wintersteiger.jpg",
    department: "Acting",
    biography:
      "Katarina Wintersteiger is an actor who grew up in a lighthouse on the Baltic coast, where she put on plays for the ships that passed. She joined a touring company at sixteen and spent ten winters performing in harbor towns.\r\n\r\nShe has played captains, spies, and one very patient mapmaker.",
    // Nine count for Known for, which holds eight.
    cast: [
      {
        title: other("tv:401", "Polar Station", "2026-11-30"),
        character: "Commander Vesna Petrova (voice)",
        episodes: 8,
      },
      { title: understudies, character: "Elsa Brandt", order: 0 },
      { title: understudies, character: "Frieda Brandt", order: 4 },
      { title: "movie:101", character: "Captain Astrid Lund", order: 0 },
      {
        title: other(
          "movie:403",
          "The Mapmaker’s Daughter",
          "2022-05-20",
          [7.42, 5310],
        ),
        character: "Marta",
        order: 2,
      },
      { title: "tv:202", character: "Ingrid Solheim", episodes: 22 },
      {
        title: other(
          "movie:404",
          "Extraordinary Weather",
          "2018-09-14",
          [6.1, 870],
        ),
        character: "Agent Lindqvist",
        order: 1,
      },
      // One episode, and a part billed too low, leave these two out of Known
      // for, whatever their votes.
      {
        title: other("tv:405", "Harbor Patrol", "2016-02-03", [7.9, 9100]),
        character: "Witness",
        episodes: 1,
      },
      {
        title: other("movie:406", "Ninety Below", "2015-01-23", [7.2, 8400]),
        character: "Tour Guide",
        order: 14,
      },
      {
        title: other("movie:407", "Salt Road", "2013-06-28", [6.6, 415]),
        character: "Young Beatrix",
        order: 5,
      },
      {
        title: {
          ...other("movie:408", "Quiet Hours", "2011-04-08", [5.9, 320]),
          poster: null,
        },
        character: "",
        order: 8,
      },
      {
        title: other("movie:409", "Untitled Lighthouse Film", ""),
        character: "Anneliese",
        order: 0,
      },
    ],
    directed: [],
  },
  {
    id: 9001,
    name: "Ines Calloway",
    photo: "/ines-calloway.jpg",
    department: "Directing",
    biography: "Ines Calloway directs films about the sea.",
    cast: [{ title: "movie:101", character: "Ferry Pilot", order: 4 }],
    directed: [
      other("movie:411", "Slack Tide", "2026-03-06", [7.1, 640]),
      "movie:101",
      other("movie:412", "The Lock Keeper", "2021-10-01", [6.5, 288]),
      other("movie:413", "Cold Harbor Road", "2018-11-09", [7.8, 2210]),
      other("movie:414", "Ferrymen", "2016-04-15", [6.9, 512]),
      other("movie:415", "Northbound", "2014-08-22", [7.3, 960]),
      other("movie:416", "A Room in Lisbon", "2012-05-11", [6.2, 134]),
      other("movie:417", "Paper Boats", "2009-02-27", [7.0, 301]),
      other("movie:418", "First Light", "2007-09-07", [5.8, 77]),
    ],
  },
  {
    id: 9003,
    name: "Theo Marsh",
    photo: null,
    department: "Acting",
    biography: "",
    cast: [
      { title: "movie:101", character: "Jonas Vale", order: 1 },
      { title: "movie:104", character: "Reporter", order: 11 },
    ],
    directed: [],
  },
  {
    id: 9008,
    name: "Wren Adeyemi",
    photo: "/wren-adeyemi.jpg",
    department: null,
    biography: "",
    cast: [
      {
        title: other("movie:421", "The Tide Tables", "2020-03-20"),
        character: "Self - Oceanographer",
        order: 0,
      },
    ],
    directed: [],
  },
];
