/**
 * Times the event listing's queries with and without its two indexes.
 *
 * The statements come from listingQueries(), the function the site itself uses,
 * and are run word for word in both phases. The indexes are the only difference.
 * They are dropped inside a transaction that is rolled back at the end.
 *
 *   npm run db:seed && npm run db:benchmark
 */
import { pool } from "@/db";
import { listingQueries } from "@/lib/events";
import type { EventQuery } from "@/lib/validation";

const RUNS = Number(process.env.BENCH_RUNS ?? 25);
const WARMUP = 5;
const INDEXES = ["events_listed_start_idx", "events_listed_category_start_idx"];

const QUERIES: Record<string, EventQuery> = {
  "one category": { search: "", categoryId: 3, page: 1, limit: 12 },
  'search "Jazz"': { search: "Jazz", categoryId: null, page: 1, limit: 12 },
};

type Timing = { median: number; p95: number; rows: number; plan: string };

const client = await pool.connect();

async function measure(text: string, params: unknown[]): Promise<Timing> {
  const times: number[] = [];
  let rows = 0;
  for (let i = 0; i < WARMUP + RUNS; i++) {
    const started = performance.now();
    rows = (await client.query(text, params)).rowCount ?? 0;
    if (i >= WARMUP) times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  const at = (share: number) => times[Math.min(times.length - 1, Math.floor(share * times.length))];

  const explained = await client.query<{ "QUERY PLAN": string }>(`explain ${text}`, params);
  const plan = explained.rows
    .map((row) => row["QUERY PLAN"].match(/(Seq Scan|Index Scan|Index Only Scan|Bitmap Heap Scan|Sort)\b[^(]*/)?.[0].trim())
    .filter((node) => node && !/categories|^Sort Key/.test(node))
    .join(" < ");
  return { median: at(0.5), p95: at(0.95), rows, plan };
}

async function measureAll(): Promise<Record<string, Timing>> {
  const now = new Date();
  const results: Record<string, Timing> = {};
  for (const [name, query] of Object.entries(QUERIES)) {
    for (const [part, statement] of Object.entries(listingQueries(query, now))) {
      const { sql, params } = statement.toSQL();
      results[`${name}, ${part}`] = await measure(sql, params);
    }
  }
  return results;
}

try {
  const [{ version, events }] = (
    await client.query("select split_part(version(), ' on ', 1) as version, (select count(*) from events) as events")
  ).rows;
  console.log(`${version}, ${events} events, median of ${RUNS} runs after ${WARMUP} warm-ups\n`);

  const withIndexes = await measureAll();
  await client.query("begin");
  for (const index of INDEXES) await client.query(`drop index ${index}`);
  const without = await measureAll();
  await client.query("rollback");

  for (const [name, after] of Object.entries(withIndexes)) {
    const before = without[name];
    console.log(name);
    for (const [label, t] of [["without", before], ["with", after]] as const) {
      console.log(
        `  ${label.padEnd(7)} ${t.median.toFixed(2).padStart(6)} ms  (p95 ${t.p95.toFixed(2)})  ${t.rows} rows  ${t.plan}`
      );
    }
    console.log(`  ${(before.median / after.median).toFixed(1)}x\n`);
  }
} finally {
  client.release();
  await pool.end();
}
