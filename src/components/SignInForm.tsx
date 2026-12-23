"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter, useSearchParams } from "next/navigation";
import Field from "@/components/Field";

export default function SignInForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Only same-site paths are honoured, so a crafted ?callbackUrl= cannot send a
  // signed-in user off to another origin. Browsers read "/\" as "//".
  const raw = params.get("callbackUrl") ?? "/events";
  const callbackUrl = /^\/(?![/\\])/.test(raw) ? raw : "/events";

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setError(null);

    const form = new FormData(event.currentTarget);
    const result = await signIn("credentials", {
      redirect: false,
      email: String(form.get("email") ?? ""),
      password: String(form.get("password") ?? ""),
    });

    if (result?.ok) {
      router.push(callbackUrl);
      router.refresh();
      return;
    }

    setSubmitting(false);
    // Deliberately does not say which of the two was wrong.
    setError("That email and password do not match an account.");
  }

  return (
    <form onSubmit={onSubmit} className="panel flex flex-col gap-5">
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <Field name="email" label="Email" type="email" autoComplete="email" required />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete="current-password"
        required
      />
      <button type="submit" disabled={submitting} className="btn btn-primary">
        {submitting ? "Signing in…" : "Sign in"}
      </button>
    </form>
  );
}
