const LINKS = [
  ["Source code", "https://github.com/JihanChowdhury334/nextjs-libary-platform"],
  ["API description", "/openapi.json"],
  ["LinkedIn", "https://www.linkedin.com/in/jihan-chowdhury-aa6506292/"],
] as const;

export default function Footer() {
  return (
    <footer className="border-t border-[var(--color-line)] bg-[var(--color-paper)]">
      <div className="mx-auto flex w-full max-w-[68rem] flex-col gap-4 px-4 py-8 text-[length:var(--text-small)] sm:flex-row sm:justify-between sm:px-6">
        <p className="max-w-md text-[var(--color-ink-muted)]">
          A portfolio project by Jihan Chowdhury. The events, hosts and venues are made-up sample
          data, and no ticket is real.
        </p>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            {LINKS.map(([label, href]) => (
              <li key={href}>
                <a href={href} className="link">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
