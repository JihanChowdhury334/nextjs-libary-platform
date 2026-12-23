/**
 * Passes on every waitlist hold that has run out. The app already does this for
 * any event it touches; run this from a scheduler so that an event nobody opens
 * still moves along.
 *
 *   npm run db:expire-holds
 */
import { pool } from "@/db";
import { sweepExpiredHolds } from "@/lib/waitlist";

try {
  console.log(`Released ${await sweepExpiredHolds()} expired holds.`);
} finally {
  await pool.end();
}
