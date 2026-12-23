import Link from "next/link";

/** Plain links, so paging works without JavaScript and every page has a URL. */
export default function Pagination({
  page,
  totalPages,
  params,
}: {
  page: number;
  totalPages: number;
  params: URLSearchParams;
}) {
  if (totalPages <= 1) return null;

  const href = (target: number) => {
    const query = new URLSearchParams(params);
    query.set("page", String(target));
    return `/events?${query}`;
  };

  return (
    <nav aria-label="Pages" className="flex items-center justify-between gap-4">
      <span className="w-28">
        {page > 1 && (
          <Link href={href(page - 1)} rel="prev" className="btn btn-secondary">
            Previous
          </Link>
        )}
      </span>
      <span className="tabular-nums">
        Page {page} of {totalPages}
      </span>
      <span className="flex w-28 justify-end">
        {page < totalPages && (
          <Link href={href(page + 1)} rel="next" className="btn btn-secondary">
            Next
          </Link>
        )}
      </span>
    </nav>
  );
}
