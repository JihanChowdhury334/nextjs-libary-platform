"use client";

import { useState } from "react";
import { signIn } from "next-auth/react";
import { useRouter } from "next/navigation";
import Field from "@/components/Field";
import { postJson } from "@/lib/client";
import { MIN_PASSWORD_LENGTH } from "@/lib/validation";

export default function SignUpForm() {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setErrors({});

    const form = new FormData(event.currentTarget);
    const [name, email, password] = ["name", "email", "password"].map((field) =>
      String(form.get(field) ?? "")
    );

    const result = await postJson("/api/signup", { name, email, password });
    if (!result.ok) {
      setSubmitting(false);
      setErrors(result.details ?? { form: result.message });
      return;
    }

    // Sign straight in rather than sending the person to a second form.
    const signedIn = await signIn("credentials", { redirect: false, email, password });
    router.push(signedIn?.ok ? "/events" : "/signin");
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} noValidate className="panel flex flex-col gap-5">
      {errors.form && (
        <p role="alert" className="field-error">
          {errors.form}
        </p>
      )}
      <Field name="name" label="Name" autoComplete="name" required error={errors.name} />
      <Field
        name="email"
        label="Email"
        type="email"
        autoComplete="email"
        required
        error={errors.email}
      />
      <Field
        name="password"
        label="Password"
        type="password"
        autoComplete="new-password"
        required
        error={errors.password}
        hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}
      />
      <button type="submit" disabled={submitting} className="btn btn-primary">
        {submitting ? "Creating account…" : "Create account"}
      </button>
    </form>
  );
}
