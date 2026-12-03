import { NextResponse } from "next/server";
import { getSessionUser } from "@/lib/auth";

/**
 * Tiny "am I logged in?" endpoint for the marketing nav. Keeping the session
 * lookup out of the server-rendered nav lets the public pages be prerendered
 * and served from cache instead of rendered on every request.
 */
export async function GET() {
  const user = await getSessionUser();
  return NextResponse.json(
    {
      authed: Boolean(user),
      dashboardHref: user?.role === "ADMIN" ? "/admin" : "/dashboard",
    },
    { headers: { "Cache-Control": "private, no-store" } },
  );
}
