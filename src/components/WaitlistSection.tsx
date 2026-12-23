import Link from "next/link";
import BorrowButton from "@/components/BorrowButton";
import WaitlistButton from "@/components/WaitlistButton";

/** `WaitlistEntry` from src/lib/waitlist.ts after a trip through JSON. */
export type WaitlistItem = {
  id: number;
  bookId: number;
  bookTitle: string;
  bookAuthor: string;
  status: "waiting" | "ready";
  position: number | null;
  expiresAt: string | null;
};

export function formatDeadline(value: string | Date): string {
  return new Date(value).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
}

export default function WaitlistSection({
  items,
  onChange,
}: {
  items: WaitlistItem[];
  onChange: () => void;
}) {
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="waitlist-heading" className="flex flex-col gap-4">
      <h2 id="waitlist-heading" className="heading-2">
        Waitlist
      </h2>
      <ul className="grid gap-4">
        {items.map((item) => {
          const ready = item.status === "ready";
          return (
            <li key={item.id} className="card">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="heading-3 min-w-0 break-words">
                      <Link
                        href={`/books/${item.bookId}`}
                        className="hover:text-[var(--color-accent-soft)]"
                      >
                        {item.bookTitle}
                      </Link>
                    </h3>
                    <span className={ready ? "chip chip-ok" : "chip chip-neutral"}>
                      {ready ? "Ready to collect" : `Number ${item.position} in line`}
                    </span>
                  </div>
                  <p className="text-muted mt-1 text-[length:var(--text-small)]">
                    {item.bookAuthor}
                  </p>
                  {ready && item.expiresAt && (
                    <p className="text-subtle mt-3 text-[length:var(--text-micro)]">
                      Held for you until {formatDeadline(item.expiresAt)}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 flex-wrap gap-2">
                  {ready && (
                    <BorrowButton bookId={item.bookId} available onBorrowed={onChange} />
                  )}
                  <WaitlistButton
                    bookId={item.bookId}
                    reservationId={item.id}
                    leaveLabel={ready ? "Give up this copy" : "Leave the waitlist"}
                    className="btn btn-secondary"
                    onDone={onChange}
                  />
                </div>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
