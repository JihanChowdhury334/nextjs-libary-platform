/**
 * Fills the database with made-up events. The random numbers are seeded, so
 * scripts/benchmark-search.ts measures the same data on every run; only the
 * dates move, because they count from today.
 *
 *   npm run db:seed                 # 5,000 events
 *   EVENT_COUNT=200 npm run db:seed
 */
import bcrypt from "bcrypt";
import { sql } from "drizzle-orm";
import { db, pool } from "@/db";
import { accounts, eventCategories, events, tickets, waitlistEntries } from "@/db/schema";
import { fromLocalInput, toLocalInput } from "@/lib/time";

const EVENT_COUNT = Number(process.env.EVENT_COUNT ?? 5000);
const BATCH_SIZE = 500;
const DAY = 24 * 60 * 60 * 1000;

// One ticket per person and event is a hard rule, so there must be more people
// than the largest event has seats.
const ATTENDEE_COUNT = 90;
const VENUES = [
  ["The Lantern Room", 24],
  ["Foundry Stage", 40],
  ["Harbour Hall", 60],
  ["Studio Nine", 12],
  ["The Copper Kettle", 18],
  ["Orchard House", 30],
  ["Union Street Theatre", 60],
  ["The Glasshouse", 36],
  ["Signal Works", 50],
  ["Little Mill Gallery", 16],
] as const;

const CATEGORIES: Record<string, { lead: string[]; subject: string[]; hosts: string[] }> = {
  Music: {
    lead: ["Unplugged", "Late Set:", "Acoustic", "Candlelit", "Back Room"],
    subject: ["Jazz Session", "Folk Evening", "String Quartet", "Soul Revue", "Piano Hour"],
    hosts: ["The Marlow Trio", "Paper Lanterns", "Ines Okafor", "North Pier Ensemble"],
  },
  Comedy: {
    lead: ["Weeknight", "First Drafts:", "Late Show:", "Two-Drink", "New Material"],
    subject: ["Stand-Up Night", "Improv Jam", "Sketch Hour", "Open Mic", "Roast Battle"],
    hosts: ["Quick Exit Comedy", "Dev Marchetti", "The Understudies", "Bo Lindqvist"],
  },
  Theatre: {
    lead: ["The Last", "The Quiet", "Return to the", "The Borrowed", "Another"],
    subject: ["Lighthouse", "Dinner Party", "Orchard", "Winter Coat", "Night Train"],
    hosts: ["Corner Stage Company", "Tin Roof Players", "Halfway House Theatre"],
  },
  Film: {
    lead: ["Restored:", "Outdoor Screening:", "Double Bill:", "Short Films:", "Director's Cut:"],
    subject: ["Silent Classics", "City at Night", "Early Animation", "Desert Stories", "Lost Reels"],
    hosts: ["Reel Room Society", "Projector Club", "Eastside Film Co-op"],
  },
  Talks: {
    lead: ["In Conversation:", "Field Notes:", "Explained:", "Panel:", "Lunch Talk:"],
    subject: ["Building Bridges", "Deep Sea Life", "City Planning", "Machine Learning", "Bird Migration"],
    hosts: ["Open Lecture Series", "Dr. Amara Voss", "Curious Minds Club"],
  },
  Workshops: {
    lead: ["Beginner", "Hands-On", "Two-Hour", "Evening", "Advanced"],
    subject: ["Pottery", "Screen Printing", "Bread Baking", "Bike Repair", "Woodcarving"],
    hosts: ["Makers' Table", "Second Shift Studio", "Rosa Whitfield"],
  },
  "Food and drink": {
    lead: ["Tasting:", "Pop-Up:", "Chef's Table:", "Market Night:", "Pairing:"],
    subject: ["Regional Cheeses", "Handmade Noodles", "Coffee Roasting", "Slow-Cooked Soups", "Small-Batch Chocolate"],
    hosts: ["Copper Pan Kitchen", "Long Table Suppers", "Theo Baptiste"],
  },
  Family: {
    lead: ["After-School", "Pyjama", "Rainy Day", "Big Little", "Backyard"],
    subject: ["Puppet Show", "Story Time", "Science Lab", "Sing-Along", "Treasure Hunt"],
    hosts: ["Paper Boat Puppets", "Small Wonders", "Captain Marigold"],
  },
};

// mulberry32: small, deterministic, good enough for picking sample text.
function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const random = rng(20270104);
const pick = <T>(xs: readonly T[]): T => xs[Math.floor(random() * xs.length)];
const between = (lo: number, hi: number) => lo + Math.floor(random() * (hi - lo + 1));

/** `count` different items, in random order. */
function sample<T>(xs: readonly T[], count: number): T[] {
  const copy = [...xs];
  for (let i = 0; i < count; i++) {
    const j = between(i, copy.length - 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, count);
}

/** How many seats go and how many people queue: most events have room, a tenth are full. */
function demand(capacity: number): { taken: number; waiting: number } {
  const roll = random();
  if (roll < 0.1) return { taken: capacity, waiting: between(0, 6) };
  if (roll < 0.2) return { taken: capacity - between(1, 4), waiting: 0 };
  return { taken: between(0, Math.floor(capacity / 2)), waiting: 0 };
}

/**
 * On a developer's machine the accounts get a well-known password. Anywhere else
 * that would hand out a staff login, so a password has to be chosen, and a
 * database that already has accounts is left alone.
 */
async function samplePassword(): Promise<string> {
  const { hostname } = new URL(process.env.DATABASE_URL ?? "");
  if (["localhost", "127.0.0.1", "[::1]"].includes(hostname)) {
    return process.env.SEED_PASSWORD ?? "password123";
  }
  const password = process.env.SEED_PASSWORD;
  if (!password || password.length < 12) {
    throw new Error("Set SEED_PASSWORD (12 characters or more) to seed a database that is not local.");
  }
  if ((await db.$count(accounts)) > 0) {
    throw new Error("This database already has accounts. Seeding would delete them.");
  }
  return password;
}

async function main() {
  const passwordHash = await bcrypt.hash(await samplePassword(), 12);

  await db.execute(
    sql`truncate table ${waitlistEntries}, ${tickets}, ${events}, ${eventCategories}, ${accounts} restart identity cascade`
  );

  const categoryRows = await db
    .insert(eventCategories)
    .values(Object.keys(CATEGORIES).map((name) => ({ name })))
    .returning();

  await db.insert(accounts).values([
    { name: "Sample Admin", email: "admin@frontrow.example", role: "admin", passwordHash },
    { name: "Sample Organizer", email: "organizer@frontrow.example", role: "organizer", passwordHash },
    { name: "Sample Attendee", email: "attendee@frontrow.example", passwordHash },
  ]);
  const attendees = await db
    .insert(accounts)
    .values(
      Array.from({ length: ATTENDEE_COUNT }, (_, i) => ({
        name: `Sample Attendee ${i + 1}`,
        email: `attendee${i + 1}@frontrow.example`,
        passwordHash,
      }))
    )
    .returning({ id: accounts.id });
  const attendeeIds = attendees.map((a) => a.id);

  const now = new Date();
  let ticketCount = 0;
  let waitingCount = 0;

  for (let done = 0; done < EVENT_COUNT; done += BATCH_SIZE) {
    const batch = Array.from({ length: Math.min(BATCH_SIZE, EVENT_COUNT - done) }, () => {
      const category = pick(categoryRows);
      const { lead, subject, hosts } = CATEGORIES[category.name];
      const [venue, capacity] = pick(VENUES);
      const day = toLocalInput(new Date(now.getTime() + between(1, 365) * DAY)).slice(0, 10);
      const time = `${between(16, 21)}:${pick(["00", "30"])}`;
      return {
        ...demand(capacity),
        event: {
          title: `${pick(lead)} ${pick(subject)}`,
          host: pick(hosts),
          venue,
          capacity,
          description: `${category.name} at ${venue}, with ${capacity} seats. This is a made-up event used as sample data.`,
          startsAt: fromLocalInput(`${day}T${time}`)!,
          categoryId: category.id,
        },
      };
    });

    const ids = await db
      .insert(events)
      .values(batch.map(({ event, taken }) => ({ ...event, seatsFree: event.capacity - taken })))
      .returning({ id: events.id });

    const ticketRows: (typeof tickets.$inferInsert)[] = [];
    const waitingRows: (typeof waitlistEntries.$inferInsert)[] = [];
    batch.forEach(({ taken, waiting }, i) => {
      const people = sample(attendeeIds, taken + waiting);
      const eventId = ids[i].id;
      ticketRows.push(...people.slice(0, taken).map((accountId) => ({ accountId, eventId })));
      waitingRows.push(...people.slice(taken).map((accountId) => ({ accountId, eventId })));
    });
    // Postgres takes at most 65,535 parameters in one statement.
    for (let i = 0; i < ticketRows.length; i += 5000) {
      await db.insert(tickets).values(ticketRows.slice(i, i + 5000));
    }
    if (waitingRows.length > 0) await db.insert(waitlistEntries).values(waitingRows);
    ticketCount += ticketRows.length;
    waitingCount += waitingRows.length;
  }

  await db.execute(sql`analyze`);
  console.log(
    `Added ${EVENT_COUNT} sample events, ${ticketCount} tickets and ${waitingCount} waitlist places.\n` +
      "Sign in as admin@, organizer@ or attendee@frontrow.example."
  );
}

try {
  await main();
} finally {
  await pool.end();
}
