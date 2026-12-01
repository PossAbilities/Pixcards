import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/guards";
import { renderEnvelopePdf, INSERT_THEMES, insertThemeKeyFor } from "@/lib/card-insert";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * GET /api/print/envelope/<orderId>  (admin only)
 * A print-ready A4 PDF of a foldable C6 envelope template that matches the
 * card insert — brand + recipient on the front, cut/fold guides.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  await requireAdmin();
  const { id } = await params;

  const order = await prisma.order.findUnique({
    where: { id },
    include: { user: { include: { profile: true } } },
  });
  if (!order) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const theme =
    INSERT_THEMES[insertThemeKeyFor(order.user.profile?.cardPreset, order.user.email)];
  const pdf = await renderEnvelopePdf({ theme, name: order.user.name || "" });
  const shortId = order.id.slice(-8).toUpperCase();
  return new NextResponse(new Uint8Array(pdf), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="pixcards-envelope-${shortId}.pdf"`,
      "Cache-Control": "private, no-store",
    },
  });
}
