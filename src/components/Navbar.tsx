"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { STAFF_ROLES } from "@/lib/roles";

export default function Navbar() {
  const { data: session, status } = useSession();
  const pathname = usePathname();
  const isStaff = session?.user?.role !== undefined && STAFF_ROLES.includes(session.user.role);

  const links = [
    ["/events", "Events"],
    ...(session ? [["/my-tickets", "My tickets"]] : []),
    ...(isStaff ? [["/admin", "Box office"]] : []),
  ];

  const item = "inline-flex min-h-11 items-center px-2 font-semibold hover:underline";

  // Few enough links to sit on a second line on a phone instead of hiding behind
  // a menu button.
  return (
    <header className="bg-[var(--color-ink)] text-[var(--color-paper)]">
      <nav
        aria-label="Main"
        className="mx-auto flex w-full max-w-[68rem] flex-wrap items-center justify-between gap-x-4 px-2 py-2 sm:px-4"
      >
        <Link
          href="/"
          className="inline-flex min-h-11 items-center px-2 text-[length:var(--text-h3)] font-extrabold text-[var(--color-stub)] [font-stretch:78%]"
        >
          Front Row
        </Link>
        <ul className="order-last flex w-full items-center sm:order-none sm:w-auto sm:flex-1">
          {links.map(([href, label]) => {
            const current = pathname === href || pathname.startsWith(`${href}/`);
            return (
              <li key={href}>
                <Link
                  href={href}
                  aria-current={current ? "page" : undefined}
                  className={`${item} ${current ? "underline decoration-[var(--color-stub)] decoration-3 underline-offset-8" : ""}`}
                >
                  {label}
                </Link>
              </li>
            );
          })}
        </ul>
        {session ? (
          <button
            type="button"
            onClick={() => signOut({ callbackUrl: "/" })}
            className={`${item} cursor-pointer`}
          >
            Sign out
          </button>
        ) : (
          status !== "loading" && (
            <div className="flex">
              <Link href="/signin" className={item}>
                Sign in
              </Link>
              <Link href="/signup" className={item}>
                Create account
              </Link>
            </div>
          )
        )}
      </nav>
    </header>
  );
}
