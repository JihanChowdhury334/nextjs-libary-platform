"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { BellRing, Loader2 } from "lucide-react";
import { apiFetch, postJson } from "@/lib/client";

/** Joins or leaves the waitlist, then lets the server re-render the page around it. */
export default function WaitlistButton({
  bookId,
  reservationId,
  leaveLabel = "Leave the waitlist",
  className = "btn btn-primary",
  onDone,
}: {
  bookId: number;
  /** The caller's open reservation for this book, when there is one. */
  reservationId: number | null;
  leaveLabel?: string;
  className?: string;
  onDone?: () => void;
}) {
  const router = useRouter();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const joined = reservationId !== null;

  async function submit() {
    setPending(true);
    setError(null);

    const result = joined
      ? await apiFetch(`/api/reservations/${reservationId}`, { method: "DELETE" })
      : await postJson("/api/reservations", { bookId });

    setPending(false);
    if (!result.ok) setError(result.message);
    // Refresh on refusal too: it means this page is out of date.
    router.refresh();
    onDone?.();
  }

  return (
    <div className="flex flex-col items-start gap-1.5">
      <button type="button" onClick={submit} disabled={pending} className={className}>
        {pending ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : (
          !joined && <BellRing className="h-4 w-4" aria-hidden="true" />
        )}
        {joined ? leaveLabel : "Join the waitlist"}
      </button>
      <p aria-live="polite">{error && <span className="field-error">{error}</span>}</p>
    </div>
  );
}
