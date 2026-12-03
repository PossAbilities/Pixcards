import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Icon } from "@/components/Icon";
import { Badge, Card, ProBadge, SectionHeading, buttonClass } from "@/components/ui";
import { prisma } from "@/lib/db";
import { requireAdmin } from "@/lib/guards";
import { material, money } from "@/lib/constants";
import { formatDate, colorFromString, initials } from "@/lib/utils";
import { getDomainDefaults, hasDomainDefaults } from "@/lib/domain-defaults";
import { AdminProfileEditor } from "@/components/admin/AdminProfileEditor";
import {
  adminUpdateProfile,
  adminAddLink,
  adminUpdateLink,
  adminDeleteLink,
  adminApplyStandardDetails,
} from "@/lib/actions/admin-profile";

export const metadata: Metadata = { title: "User · Admin" };

const STATUS_COLOR: Record<string, "neutral" | "primary" | "success" | "warning" | "danger" | "info"> = {
  PENDING: "neutral",
  PAID: "info",
  PRINTING: "warning",
  SHIPPED: "primary",
  DELIVERED: "success",
  CANCELLED: "danger",
};

function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <dt className="text-xs font-semibold uppercase tracking-wide text-faint">{label}</dt>
      <dd className="mt-1 text-sm text-ink">{children || <span className="text-muted">—</span>}</dd>
    </div>
  );
}

export default async function AdminUserDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireAdmin();
  const { id } = await params;

  const user = await prisma.user.findUnique({
    where: { id },
    include: {
      profile: { include: { links: { orderBy: { position: "asc" } } } },
      orgMembership: { include: { org: { select: { name: true } } } },
      orders: { orderBy: { createdAt: "desc" } },
      cards: { orderBy: { createdAt: "desc" }, include: { order: { select: { id: true } } } },
    },
  });
  if (!user) notFound();

  const profile = user.profile;
  const domain = user.email.slice(user.email.lastIndexOf("@") + 1);
  const defaults = await getDomainDefaults(domain);
  const standardLabel = hasDomainDefaults(defaults) ? domain : null;
  const isPro = user.plan === "PRO";

  return (
    <div className="space-y-8">
      <div>
        <Link
          href="/admin/users"
          className="inline-flex items-center gap-1 text-sm font-medium text-muted transition-colors hover:text-ink"
        >
          <Icon name="arrow_back" className="text-[18px]" />
          Back to users
        </Link>
      </div>

      {/* Header */}
      <header className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-4">
          <span
            className="grid h-14 w-14 shrink-0 place-items-center rounded-full text-lg font-bold text-white"
            style={{ background: colorFromString(user.name || user.email) }}
          >
            {initials(user.name || user.email)}
          </span>
          <div>
            <h1 className="font-display text-3xl font-extrabold text-ink">{user.name}</h1>
            <p className="mt-0.5 text-muted">{user.email}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              {isPro ? <ProBadge /> : <Badge color="neutral">Free</Badge>}
              {user.role === "ADMIN" && <Badge color="primary">Admin</Badge>}
              {user.emailVerifiedAt ? (
                <Badge color="success">Email verified</Badge>
              ) : (
                <Badge color="warning">Unverified</Badge>
              )}
              {user.orgMembership && <Badge color="info">{user.orgMembership.org.name}</Badge>}
            </div>
          </div>
        </div>
        <div className="flex flex-wrap gap-2">
          {profile && (
            <Link href={`/u/${profile.username}`} target="_blank" className={buttonClass("outline", "sm")}>
              <Icon name="open_in_new" className="text-[16px]" />
              View public profile
            </Link>
          )}
          <Link href={`/admin/users/${user.id}/card`} className={buttonClass("outline", "sm")}>
            <Icon name="design_services" className="text-[16px]" />
            Design their card
          </Link>
          <Link
            href={`/admin/cards?newOrder=${encodeURIComponent(user.id)}`}
            className={buttonClass("primary", "sm")}
          >
            <Icon name="print" className="text-[16px]" />
            Create print order
          </Link>
        </div>
      </header>

      {/* Account */}
      <Card className="p-6">
        <SectionHeading icon="account_circle" title="Account" />
        <dl className="grid gap-4 sm:grid-cols-3">
          <Detail label="Plan">
            {isPro ? (user.proUntil ? `Pro until ${formatDate(user.proUntil)}` : "Pro (lifetime)") : "Free"}
            {isPro && user.proComplimentary ? " · complimentary" : ""}
          </Detail>
          <Detail label="Role">{user.role === "ADMIN" ? "Admin" : "User"}</Detail>
          <Detail label="Organisation">
            {user.orgMembership ? `${user.orgMembership.org.name} (${user.orgMembership.role})` : ""}
          </Detail>
          <Detail label="Joined">{formatDate(user.createdAt)}</Detail>
          <Detail label="Invited">{user.invitedAt ? formatDate(user.invitedAt) : ""}</Detail>
          <Detail label="Set up account">
            {user.inviteAcceptedAt ? formatDate(user.inviteAcceptedAt) : ""}
          </Detail>
        </dl>
      </Card>

      {/* Profile editor */}
      {profile ? (
        <AdminProfileEditor
          initial={{
            name: user.name,
            username: profile.username,
            jobTitle: profile.jobTitle ?? "",
            company: profile.company ?? "",
            bio: profile.bio ?? "",
            location: profile.location ?? "",
            phone: profile.phone ?? "",
            email: profile.email ?? "",
          }}
          links={profile.links.map((l) => ({
            id: l.id,
            platform: l.platform,
            label: l.label,
            url: l.url,
            orgLocked: l.orgLocked,
          }))}
          standardLabel={standardLabel}
          saveProfile={adminUpdateProfile.bind(null, user.id)}
          addLink={adminAddLink.bind(null, user.id)}
          updateLink={adminUpdateLink.bind(null, user.id)}
          deleteLink={adminDeleteLink.bind(null, user.id)}
          applyStandard={adminApplyStandardDetails.bind(null, user.id)}
        />
      ) : (
        <Card className="p-6">
          <p className="text-sm text-muted">This user has no profile yet.</p>
        </Card>
      )}

      {/* Orders */}
      <Card className="p-6">
        <SectionHeading icon="receipt_long" title={`Card orders (${user.orders.length})`} />
        {user.orders.length === 0 ? (
          <p className="text-sm text-muted">No orders yet.</p>
        ) : (
          <ul className="divide-y divide-black/5">
            {user.orders.map((o) => (
              <li key={o.id} className="flex items-center justify-between gap-3 py-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-semibold text-ink">
                    #{o.id.slice(-8).toUpperCase()}
                    <Badge color={STATUS_COLOR[o.status] ?? "neutral"}>{o.status}</Badge>
                  </p>
                  <p className="mt-0.5 text-xs text-muted">
                    {material(o.material).name} · qty {o.quantity} · {money(o.priceCents)} ·{" "}
                    {formatDate(o.createdAt)}
                  </p>
                </div>
                <Link href={`/admin/orders/${o.id}`} className={buttonClass("outline", "sm")}>
                  <Icon name="tune" className="text-[16px]" />
                  Open &amp; edit
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {/* NFC cards */}
      <Card className="p-6">
        <SectionHeading icon="contactless" title={`NFC cards (${user.cards.length})`} />
        {user.cards.length === 0 ? (
          <p className="text-sm text-muted">No NFC cards linked to this user.</p>
        ) : (
          <ul className="divide-y divide-black/5">
            {user.cards.map((c) => (
              <li key={c.id} className="flex items-center justify-between gap-3 py-2.5">
                <span className="font-mono text-sm text-ink">{c.code}</span>
                <span className="flex items-center gap-2">
                  {c.encoded ? (
                    <Badge color="success">Encoded</Badge>
                  ) : (
                    <Badge color="neutral">Not encoded</Badge>
                  )}
                  {c.order && (
                    <Link
                      href={`/admin/orders/${c.order.id}`}
                      className="text-xs font-medium text-primary hover:underline"
                    >
                      order #{c.order.id.slice(-8).toUpperCase()}
                    </Link>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
