"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { buttonClass } from "@/components/ui";
import { MobileMenu } from "./MobileMenu";

type Session = { authed: boolean; dashboardHref: string };

/**
 * The logged-in/out part of the marketing nav. Fetched client-side so the
 * pages using SiteNav stay static; renders the logged-out state until known.
 */
export function NavAuth() {
  const [session, setSession] = useState<Session>({
    authed: false,
    dashboardHref: "/dashboard",
  });

  useEffect(() => {
    let cancelled = false;
    fetch("/api/session", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((s: Session | null) => {
        if (!cancelled && s) setSession(s);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="flex items-center gap-3">
      {session.authed ? (
        <Link href={session.dashboardHref} className={buttonClass("primary", "md", "max-sm:hidden")}>
          Dashboard
        </Link>
      ) : (
        <>
          <Link
            href="/login"
            className="hidden sm:inline-flex text-sm font-semibold text-muted hover:text-primary transition-colors"
          >
            Log in
          </Link>
          <Link href="/register" className={buttonClass("primary", "md", "max-sm:hidden")}>
            Create an account
          </Link>
        </>
      )}
      <MobileMenu authed={session.authed} dashboardHref={session.dashboardHref} />
    </div>
  );
}
