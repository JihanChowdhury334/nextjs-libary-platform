"use client";

import { useEffect } from "react";
import Link from "next/link";

/**
 * Last line of defence for the UI. The digest lets a report be matched to a
 * server log line; the error message itself is never shown.
 */
export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="page">
      <div className="panel flex flex-col items-start gap-4 py-10 sm:px-8" role="alert">
        <h1 className="heading-2">This page could not be loaded</h1>
        <p className="text-[var(--color-ink-muted)]">
          The error has been logged.{error.digest && ` Reference: ${error.digest}`}
        </p>
        <div className="flex flex-wrap gap-3">
          <button type="button" onClick={reset} className="btn btn-primary">
            Try again
          </button>
          <Link href="/events" className="btn btn-secondary">
            See all events
          </Link>
        </div>
      </div>
    </div>
  );
}
