"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

/**
 * Drives the listing through the URL rather than local state: filtering happens
 * in Postgres, a search can be shared or bookmarked, and the back button works.
 * The delay only holds back the navigation, not the typing.
 */
export default function EventSearchForm({
  categories,
}: {
  categories: { id: number; name: string }[];
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [isPending, startTransition] = useTransition();
  const [search, setSearch] = useState(params.get("search") ?? "");
  const firstRender = useRef(true);

  function navigate(next: Record<string, string>) {
    const query = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(next)) {
      if (value) query.set(key, value);
      else query.delete(key);
    }
    // Any change to the filters invalidates the current page number.
    query.delete("page");
    startTransition(() => router.replace(`/events?${query}`, { scroll: false }));
  }

  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const timer = setTimeout(() => navigate({ search }), 300);
    return () => clearTimeout(timer);
    // Only typing should start the timer, not the navigation it causes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  return (
    <form
      role="search"
      aria-busy={isPending}
      className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_14rem]"
      onSubmit={(e) => {
        e.preventDefault();
        navigate({ search });
      }}
    >
      <div className="field">
        <label htmlFor="search" className="field-label">
          Search
        </label>
        <input
          id="search"
          type="search"
          name="search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Event, performer or venue"
          className="input"
          autoComplete="off"
        />
      </div>
      <div className="field">
        <label htmlFor="category" className="field-label">
          Category
        </label>
        <select
          id="category"
          name="category"
          value={params.get("category") ?? ""}
          onChange={(e) => navigate({ category: e.target.value })}
          className="input"
        >
          <option value="">All categories</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
    </form>
  );
}
