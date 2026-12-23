import Link from "next/link";

/** Shown in place of a list with nothing in it. */
export default function EmptyState({
  title,
  body,
  action,
}: {
  title: string;
  body: string;
  action?: { href: string; label: string };
}) {
  return (
    <div className="panel flex flex-col items-start gap-3 py-10 sm:px-8">
      <h2 className="heading-2">{title}</h2>
      <p className="max-w-prose text-[var(--color-ink-muted)]">{body}</p>
      {action && (
        <Link href={action.href} className="btn btn-secondary mt-2">
          {action.label}
        </Link>
      )}
    </div>
  );
}
