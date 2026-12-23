/**
 * Runs before every build. A production build on Vercel stops here when its
 * database does not have the ticketing tables, which leaves the version that is
 * already live untouched. It only reads. Other builds need no database.
 */
import { pool } from "@/db";

if (process.env.VERCEL_ENV === "production") {
  const help =
    "Point DATABASE_URL at a database for the ticketing app and run `npm run db:migrate` on it, " +
    "then deploy again. README.md, under Setup, has the steps.";
  try {
    const { rows } = await pool.query("select to_regclass('public.waitlist_entries') as name");
    if (rows[0].name === null) throw new Error("The ticketing tables are missing.");
  } catch (error) {
    console.error(`Production build stopped: ${error instanceof Error ? error.message : error}`);
    console.error(help);
    process.exitCode = 1;
  } finally {
    await pool.end().catch(() => {});
  }
}
