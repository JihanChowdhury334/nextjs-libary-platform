"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { apiFetch, postJson } from "@/lib/client";

/**
 * Sends one request, then has the server render the page again. Claiming,
 * cancelling, joining and leaving all work this way, so the page only ever shows
 * what the database says and no component keeps its own copy of the seat count.
 */
export default function ActionButton({
  label,
  pendingLabel,
  description,
  request,
  confirm,
  className = "btn btn-primary",
}: {
  label: string;
  pendingLabel: string;
  /** Read out after the label, to tell buttons in a list apart. */
  description?: string;
  request: { post: string; body: unknown } | { delete: string };
  /** Asks once more before sending. */
  confirm?: { label: string; dismiss: string };
  className?: string;
}) {
  const router = useRouter();
  const [state, setState] = useState<"idle" | "confirming" | "pending">("idle");
  const [error, setError] = useState<string | null>(null);

  async function send() {
    setState("pending");
    setError(null);
    const result =
      "post" in request
        ? await postJson(request.post, request.body)
        : await apiFetch(request.delete, { method: "DELETE" });
    setState("idle");
    if (!result.ok) setError(result.message);
    // Refresh on refusal too: it means this page is out of date.
    router.refresh();
  }

  const confirming = state === "confirming";
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        className={className}
        disabled={state === "pending"}
        onClick={() => (confirm && !confirming ? setState("confirming") : void send())}
      >
        {state === "pending" ? pendingLabel : confirming ? confirm?.label : label}
        {description && <span className="sr-only"> {description}</span>}
      </button>
      {confirming && (
        <button type="button" className="link self-center py-2" onClick={() => setState("idle")}>
          {confirm?.dismiss}
        </button>
      )}
      <p aria-live="polite" className="field-error">
        {error}
      </p>
    </div>
  );
}
