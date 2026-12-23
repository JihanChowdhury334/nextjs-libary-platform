"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import Field from "@/components/Field";
import { postJson } from "@/lib/client";

export default function NewEventForm({
  categories,
}: {
  categories: { id: number; name: string }[];
}) {
  const router = useRouter();
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitting(true);
    setErrors({});

    const payload = Object.fromEntries(new FormData(event.currentTarget));
    const result = await postJson<{ event: { id: number } }>("/api/events", payload);
    if (result.ok) {
      router.push(`/events/${result.data.event.id}`);
      return;
    }
    setSubmitting(false);
    // The API answers per field, so each message lands next to its input.
    setErrors(result.details ?? { form: result.message });
  }

  return (
    <form onSubmit={onSubmit} noValidate className="panel flex flex-col gap-6">
      {errors.form && (
        <p role="alert" className="field-error">
          {errors.form}
        </p>
      )}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          name="title"
          label="Title"
          required
          error={errors.title}
          className="sm:col-span-2"
        />
        <Field name="host" label="Host or performer" required error={errors.host} />
        <Field name="venue" label="Venue" required error={errors.venue} />
        <Field
          name="startsAt"
          label="Starts"
          type="datetime-local"
          required
          error={errors.startsAt}
          hint="Toronto time"
        />
        <Field
          name="capacity"
          label="Number of seats"
          type="number"
          min={1}
          required
          error={errors.capacity}
          hint="Every seat starts free."
        />
        <Field name="categoryId" label="Category" as="select" error={errors.categoryId}>
          <option value="">None</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </Field>
        <Field
          name="description"
          label="Description (optional)"
          as="textarea"
          error={errors.description}
          className="sm:col-span-2"
        />
      </div>
      <button type="submit" disabled={submitting} className="btn btn-primary self-start">
        {submitting ? "Adding…" : "Add event"}
      </button>
    </form>
  );
}
