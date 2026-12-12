// Jobs-owned daily seed table (plan 09, D-29): word and gloss values copied
// from the sim seed (src/sim/seed/seeds.ts + glosses.ts) because nothing
// outside src/sim may import the simulator. English only at launch; the
// per-language shape allows more shelves without a migration. Day mapping
// mirrors the sim's seedForDate (day index since the epoch, modulo count)
// so server seeds match what the simulator showed for the same date.

export interface SeedWordEntry {
  word: string;
  gloss: string;
}

export const SEED_ENTRIES_BY_LANG: Record<
  string,
  readonly SeedWordEntry[]
> = {
  en: [
    { word: "ferry", gloss: "a boat that carries people across water" },
    { word: "lint", gloss: "soft fibres that gather in pockets and corners" },
    { word: "overtime", gloss: "work done past the hour you were meant to stop" },
    { word: "pocket", gloss: "a small pouch sewn into clothing for keeping things" },
    { word: "kettle", gloss: "a vessel for boiling water, with a spout and handle" },
    { word: "stairwell", gloss: "the space around a flight of stairs inside a building" },
    { word: "orchard", gloss: "ground planted with fruit trees" },
    { word: "receipt", gloss: "a small printed record of something bought" },
    { word: "doormat", gloss: "a mat at a door for wiping shoes" },
    { word: "timetable", gloss: "a list of times when trains or buses leave" },
    { word: "plum", gloss: "a small purple fruit with a stone inside" },
    { word: "scaffolding", gloss: "a temporary frame of poles for reaching high work" },
    { word: "apron", gloss: "a cloth worn over clothes to keep them clean" },
    { word: "curbstone", gloss: "the stone edge where a pavement meets the road" },
    { word: "nightshift", gloss: "work done through the night while others sleep" },
    { word: "padlock", gloss: "a lock with a hinged shackle, closed through a hasp" },
    { word: "envelope", gloss: "a paper cover folded around a letter" },
    { word: "greenhouse", gloss: "a glass house where tender plants are grown warm" },
    { word: "handrail", gloss: "a rail along stairs to hold for balance" },
    { word: "mends", gloss: "repairs a tear or break so something can be used again" },
    { word: "bucket", gloss: "an open container with a handle, for carrying liquid" },
    { word: "postcard", gloss: "a card sent without an envelope, picture on one side" },
    { word: "toolbox", gloss: "a box for carrying tools" },
    { word: "harbour", gloss: "a sheltered place where ships moor" },
    { word: "sweater", gloss: "a warm knitted garment for the upper body" },
    { word: "cabbage", gloss: "a round green vegetable with tightly packed leaves" },
    { word: "footbridge", gloss: "a small bridge made for people on foot" },
    { word: "ledger", gloss: "a book where money in and out is written" },
    { word: "teacup", gloss: "a small cup for drinking tea" },
    { word: "broomcupboard", gloss: "a narrow cupboard where a broom is kept" },
    { word: "raincoat", gloss: "a waterproof coat for wet weather" },
    { word: "allotment", gloss: "a small rented plot for growing vegetables" },
    { word: "ticketstub", gloss: "the kept half of a ticket after the other half is taken" },
    { word: "washline", gloss: "a line outdoors where washing is hung to dry" },
    { word: "ditch", gloss: "a long hollow in the ground for draining water" },
    { word: "peppermint", gloss: "a herb with a sharp cool taste" },
    { word: "gatepost", gloss: "the upright post a gate hangs from" },
    { word: "leftovers", gloss: "food still uneaten after a meal" },
    { word: "hoarfrost", gloss: "white frost on grass on a clear cold night" },
    { word: "glove", gloss: "a covering for the hand with a place for each finger" },
    { word: "wheelbarrow", gloss: "a one-wheeled barrow pushed by hand" },
    { word: "porchlight", gloss: "a light by a front door, left on for arrivals" },
    { word: "newspaper", gloss: "a paper with news, printed daily" },
    { word: "sparrow", gloss: "a small brown bird common near houses" },
    { word: "cellar", gloss: "a room under a house for storing things cool" },
    { word: "thimble", gloss: "a small cap worn on a finger while sewing" },
    { word: "ferryman", gloss: "a person who works a ferry across water" },
    { word: "shoulder", gloss: "the part where the arm joins the body" },
    { word: "drizzle", gloss: "fine rain falling lightly" },
    { word: "invoice", gloss: "a bill sent for work done or goods supplied" },
    { word: "orchardgate", gloss: "the gate into an orchard" },
    { word: "satchel", gloss: "a bag carried over one shoulder or by a strap" },
    { word: "sourdough", gloss: "bread leavened by a living starter, gently sour" },
    { word: "kerb", gloss: "the edge of a pavement, the raised stone by the road" },
    { word: "borrowed", gloss: "taken for a while with leave to return it" },
    { word: "secondhand", gloss: "previously owned by someone else" },
    { word: "lampglow", gloss: "the soft light a lamp gives out" },
    { word: "undercoat", gloss: "the first coat of paint under the top one" },
    { word: "milkcrate", gloss: "a stacking crate for carrying milk bottles" },
    { word: "backstairs", gloss: "stairs at the back, away from the main rooms" },
  ],
};

export function seedEntriesForLang(
  lang: string,
): readonly SeedWordEntry[] {
  return SEED_ENTRIES_BY_LANG[lang] ?? [];
}

/** Entry for a UTC date: epoch day index modulo the language shelf size. */
export function seedEntryForDate(
  lang: string,
  date: Date,
): SeedWordEntry | null {
  const entries = seedEntriesForLang(lang);
  if (entries.length === 0) {
    return null;
  }
  const dayIndex = Math.floor(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) /
      86_400_000,
  );
  const index =
    ((dayIndex % entries.length) + entries.length) % entries.length;
  return entries[index] ?? null;
}

/** The UTC dates a seed run upserts: today plus/minus two days, at midnight. */
export function seedWindowDates(now: Date): Date[] {
  const today = Date.UTC(
    now.getUTCFullYear(),
    now.getUTCMonth(),
    now.getUTCDate(),
  );
  return [-2, -1, 0, 1, 2].map(
    (offset) => new Date(today + offset * 86_400_000),
  );
}
