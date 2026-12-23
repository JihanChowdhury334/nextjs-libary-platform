import test, { describe } from "node:test";
import assert from "node:assert/strict";
import {
  parseEventQuery,
  parseEventRef,
  parseNewEvent,
  parseSignup,
  toPositiveInt,
} from "@/lib/validation";
import { escapeLike } from "@/lib/events";
import { fromLocalInput, shortDateTime, toLocalInput } from "@/lib/time";

const NOW = new Date("2027-01-04T09:00:00Z");
const valid = {
  title: "  Winter Jazz ",
  host: " The Quartet ",
  venue: "Main Hall",
  startsAt: "2027-02-01T19:30",
  capacity: "120",
};
const errorsOf = (body: unknown) => {
  const result = parseNewEvent(body, NOW);
  return result.ok ? [] : Object.keys(result.errors).sort();
};

describe("input validation", () => {
  test("rejects non-integer and hostile event ids", () => {
    for (const bad of [undefined, null, "abc", -1, 0, 1.5, "1; drop table events", [1], {}]) {
      assert.equal(parseEventRef({ eventId: bad }).ok, false, `should reject ${JSON.stringify(bad)}`);
    }
    assert.deepEqual(parseEventRef({ eventId: "7" }), { ok: true, value: { eventId: 7 } });
  });

  test("rejects a body that is not an object", () => {
    for (const bad of ["nope", [1, 2], null]) assert.equal(parseEventRef(bad).ok, false);
  });

  test("toPositiveInt refuses values that lose precision", () => {
    assert.equal(toPositiveInt("9007199254740993"), null);
    assert.equal(toPositiveInt(Number.MAX_SAFE_INTEGER), Number.MAX_SAFE_INTEGER);
  });

  test("a new event is trimmed, and its local time becomes an instant", () => {
    const result = parseNewEvent({ ...valid, description: "   " }, NOW);
    assert.ok(result.ok);
    assert.deepEqual(result.value, {
      title: "Winter Jazz",
      host: "The Quartet",
      venue: "Main Hall",
      description: null,
      startsAt: new Date("2027-02-02T00:30:00Z"),
      capacity: 120,
      categoryId: null,
    });
  });

  test("a new event needs every required field, a future start and a sane capacity", () => {
    assert.deepEqual(errorsOf({}), ["capacity", "host", "startsAt", "title", "venue"]);
    assert.deepEqual(errorsOf({ ...valid, startsAt: "2027-01-04T03:59" }), ["startsAt"]);
    assert.deepEqual(errorsOf({ ...valid, startsAt: "next Friday" }), ["startsAt"]);
    for (const capacity of [0, -5, 1.5, 100_001]) {
      assert.deepEqual(errorsOf({ ...valid, capacity }), ["capacity"]);
    }
  });

  test("a client cannot choose how many seats are free", () => {
    const result = parseNewEvent({ ...valid, seatsFree: 9999 }, NOW);
    assert.ok(result.ok);
    assert.equal("seatsFree" in result.value, false);
  });

  test("signup normalises email and enforces both password limits", () => {
    const signup = (password: string) =>
      parseSignup({ name: " Ada ", email: "  ADA@Example.COM ", password });
    assert.equal(signup("short").ok, false);
    assert.equal(signup("x".repeat(73)).ok, false, "bcrypt ignores everything past 72 bytes");

    const ok = signup("correct horse");
    assert.ok(ok.ok);
    assert.deepEqual([ok.value.name, ok.value.email], ["Ada", "ada@example.com"]);
  });

  test("a search clamps its page size and ignores junk", () => {
    const q = parseEventQuery(
      new URLSearchParams({ limit: "10000", page: "-3", category: "abc", search: "x".repeat(500) })
    );
    assert.deepEqual([q.limit, q.page, q.categoryId, q.search.length], [50, 1, null, 100]);
  });

  test("LIKE wildcards typed by a visitor are escaped, not executed", () => {
    assert.equal(escapeLike("100%"), "100\\%");
    assert.equal(escapeLike("a_b"), "a\\_b");
    assert.equal(escapeLike("back\\slash"), "back\\\\slash");
  });
});

describe("local time", () => {
  test("winter and summer times convert and come back unchanged", () => {
    for (const [local, utc] of [
      ["2027-01-15T19:30", "2027-01-16T00:30:00.000Z"],
      ["2027-07-15T19:30", "2027-07-15T23:30:00.000Z"],
    ]) {
      const instant = fromLocalInput(local);
      assert.equal(instant?.toISOString(), utc);
      assert.equal(toLocalInput(instant!), local);
    }
  });

  test("the hour that spring skips is refused, and the one autumn repeats means its first pass", () => {
    assert.equal(fromLocalInput("2027-03-14T02:30"), null);
    assert.equal(fromLocalInput("2027-11-07T01:30")?.toISOString(), "2027-11-07T05:30:00.000Z");
  });

  test("impossible dates are refused", () => {
    for (const bad of ["2027-02-30T10:00", "2027-13-01T10:00", "2027-01-01T25:00", "2027-01-01", ""]) {
      assert.equal(fromLocalInput(bad), null, bad);
    }
  });

  test("times are shown in the venue's zone, not the server's", () => {
    assert.match(shortDateTime("2027-02-02T00:30:00Z"), /Mon.*Feb.* 1.*7:30/);
  });
});
