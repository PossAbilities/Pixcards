"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { ORDER_STATUSES, material } from "@/lib/constants";
import { generateCardCode } from "@/lib/cards";
import { sendOrderShipped } from "@/lib/email/dispatch";
import { recordEvent } from "@/lib/events";
import { PRESET_PROFILE_THEME } from "@/lib/card-preset-meta";
import { presetUpdate } from "@/lib/preset-apply";
import {
  applyDomainDefaultsToProfile,
  getDomainDefaults,
  hasDomainDefaults,
  type DomainDefaultsData,
} from "@/lib/domain-defaults";
import crypto from "crypto";
import { z } from "zod";
import { hashPassword } from "@/lib/auth";
import { appUrl } from "@/lib/constants";
import { slugify } from "@/lib/utils";
import { createResetToken, INVITE_TTL_MS } from "@/lib/password-reset";
import { sendAccountInvite } from "@/lib/email/dispatch";
import { sendEmail } from "@/lib/email/send";
import { passwordResetEmail } from "@/lib/email/templates";
import { applyLinksToMember, syncProfileToOrg } from "@/lib/org-membership";
import type { OrderStatus, OrgRole, Plan, Role } from "@prisma/client";

async function requireAdminUser() {
  const user = await getSessionUser();
  if (!user || user.role !== "ADMIN") throw new Error("Forbidden");
  return user;
}

export type AdminResult = { ok: boolean; error?: string };

export async function updateOrderStatus(
  orderId: string,
  status: string,
  trackingNumber?: string,
): Promise<AdminResult> {
  await requireAdminUser();
  if (!ORDER_STATUSES.includes(status as (typeof ORDER_STATUSES)[number])) {
    return { ok: false, error: "Invalid status" };
  }
  const prev = await prisma.order.findUnique({
    where: { id: orderId },
    select: { status: true },
  });
  await prisma.order.update({
    where: { id: orderId },
    data: {
      status: status as OrderStatus,
      ...(trackingNumber !== undefined ? { trackingNumber } : {}),
    },
  });
  // Email the customer the first time an order is marked shipped.
  if (status === "SHIPPED" && prev?.status !== "SHIPPED") {
    await sendOrderShipped(orderId);
  }
  if (prev && prev.status !== status) {
    await recordEvent({
      type: "ORDER_STATUS",
      title: `Order ${orderId.slice(-8).toUpperCase()} → ${status}`,
      meta: { orderId, from: prev.status, to: status },
    });
  }
  revalidatePath("/admin/orders");
  revalidatePath("/admin");
  revalidatePath("/dashboard/orders");
  return { ok: true };
}

/**
 * Delete an order. Also removes its un-encoded cards (so a team/test order
 * can be cleanly re-placed); any already-encoded cards are kept but unlinked.
 */
export async function deleteOrder(orderId: string): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      include: { cards: true },
    });
    if (!order) return { ok: false, error: "Order not found." };

    await prisma.card.deleteMany({ where: { orderId, encoded: false } });
    await prisma.order.delete({ where: { id: orderId } });

    await recordEvent({
      type: "ORDER_STATUS",
      title: `Order ${orderId.slice(-8).toUpperCase()} deleted`,
      meta: { orderId, cards: order.cards.length },
    });
    revalidatePath("/admin/orders");
    revalidatePath("/admin");
    revalidatePath("/dashboard/orders");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not delete the order." };
  }
}

const orderEditSchema = z.object({
  cardName: z.string().trim().max(60, "Name on card can be up to 60 characters.").optional().default(""),
  material: z.string().trim().min(1).max(40),
  quantity: z.coerce.number().int().min(1, "Quantity must be at least 1.").max(500, "Quantity can be up to 500."),
  shipName: z.string().trim().max(120).optional().default(""),
  shipAddress: z.string().trim().max(300).optional().default(""),
  shipCity: z.string().trim().max(120).optional().default(""),
  shipPostal: z.string().trim().max(20).optional().default(""),
  shipCountry: z.string().trim().max(60).optional().default(""),
});

export type AdminOrderEditInput = {
  cardName?: string;
  material: string;
  quantity: number | string;
  shipName?: string;
  shipAddress?: string;
  shipCity?: string;
  shipPostal?: string;
  shipCountry?: string;
};

/**
 * Edit an order's details: name printed on the card, material, quantity and
 * shipping address. The total is recomputed from the material's unit price ×
 * quantity, except for free (£0) staff orders, which stay free.
 */
export async function adminUpdateOrder(
  orderId: string,
  input: AdminOrderEditInput,
): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const order = await prisma.order.findUnique({
      where: { id: orderId },
      select: { priceCents: true },
    });
    if (!order) return { ok: false, error: "Order not found." };

    const parsed = orderEditSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
    }
    const d = parsed.data;
    const unit = material(d.material).priceCents;
    // Keep free staff orders free; otherwise recost from the unit price.
    const priceCents = order.priceCents === 0 ? 0 : unit * d.quantity;

    await prisma.order.update({
      where: { id: orderId },
      data: {
        cardName: d.cardName,
        material: d.material,
        quantity: d.quantity,
        priceCents,
        shipName: d.shipName,
        shipAddress: d.shipAddress,
        shipCity: d.shipCity,
        shipPostal: d.shipPostal,
        shipCountry: d.shipCountry,
      },
    });

    await recordEvent({
      type: "ORDER_STATUS",
      title: `Order ${orderId.slice(-8).toUpperCase()} details edited`,
      meta: { orderId },
    });
    revalidatePath(`/admin/orders/${orderId}`);
    revalidatePath("/admin/orders");
    revalidatePath("/dashboard/orders");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not update the order." };
  }
}

/** Delete all of a user's card orders and the NFC cards linked to them. */
export async function clearUserCardsAndOrders(userId: string): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true },
    });
    if (!user) return { ok: false, error: "User not found." };

    // Unlink the user's cards from any orders first, then delete both —
    // avoids FK issues and works even on shared/team orders.
    await prisma.card.deleteMany({ where: { userId } });
    const orders = await prisma.order.deleteMany({ where: { userId } });

    await recordEvent({
      type: "SECURITY",
      title: `Cleared ${orders.count} order(s) + cards for ${user.email}`,
      meta: { userId, orders: orders.count },
    });
    revalidatePath("/admin/orders");
    revalidatePath("/admin/cards");
    revalidatePath("/admin/users");
    revalidatePath("/dashboard/orders");
    revalidatePath("/dashboard/cards");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not clear cards & orders." };
  }
}


/**
 * Attach (or clear) a starting card template on a user: sets their profile
 * theme to match, and — if they haven't customised a design yet — seeds an
 * editable copy of the template's design so they have something to tweak in
 * their own card designer rather than a blank canvas.
 */
export async function setUserCardPreset(
  userId: string,
  preset: string | null,
): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const profile = await prisma.profile.findUnique({ where: { userId } });
    if (!profile) return { ok: false, error: "That user has no profile yet." };
    const data = await presetUpdate(profile, preset);
    await prisma.profile.update({ where: { userId }, data });
    await recordEvent({
      type: "SECURITY",
      title: `Card preset ${preset ? `"${preset}" attached to` : "cleared from"} a user`,
      meta: { userId, preset },
    });
    revalidatePath("/admin/users");
    revalidatePath("/dashboard");
    revalidatePath("/dashboard/order");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not update card template." };
  }
}

/**
 * Attach a card preset to every account whose email is on a given domain
 * (e.g. "possabilities.org.uk"). Skips accounts that have customised their
 * own design. Returns how many profiles were updated.
 */
export async function attachPresetToDomain(
  preset: string,
  domain: string,
): Promise<AdminResult & { updated?: number; skipped?: number }> {
  try {
    await requireAdminUser();
    if (!PRESET_PROFILE_THEME[preset]) {
      return { ok: false, error: "Unknown preset." };
    }
    const clean = domain.trim().toLowerCase().replace(/^@+/, "");
    if (!clean || !clean.includes(".")) {
      return { ok: false, error: "Enter a valid email domain, e.g. possabilities.org.uk" };
    }
    const users = await prisma.user.findMany({
      where: { email: { endsWith: `@${clean}` } },
      include: { profile: { select: { id: true, cardPreset: true, cardDesign: true } } },
    });
    let updated = 0;
    let skipped = 0;
    for (const u of users) {
      if (!u.profile) {
        skipped++;
        continue;
      }
      if (u.profile.cardPreset === "custom") {
        skipped++;
        continue;
      }
      const data = await presetUpdate(u.profile, preset);
      await prisma.profile.update({ where: { id: u.profile.id }, data });
      updated++;
    }
    await recordEvent({
      type: "SECURITY",
      title: `Preset "${preset}" applied to @${clean} (${updated} account${updated === 1 ? "" : "s"})`,
      meta: { preset, domain: clean, updated, skipped },
    });
    revalidatePath("/admin/users");
    revalidatePath("/dashboard");
    return { ok: true, updated, skipped };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not apply the preset." };
  }
}

/** Save a domain's standard-details template (company + website + socials). */
export async function setDomainDefaults(
  domain: string,
  data: DomainDefaultsData,
): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const clean = domain.trim().toLowerCase().replace(/^@+/, "");
    if (!clean || !clean.includes(".")) {
      return { ok: false, error: "Enter a valid email domain, e.g. possabilities.org.uk" };
    }
    const payload = {
      company: data.company.trim(),
      website: data.website.trim(),
      linkedin: data.linkedin.trim(),
      facebook: data.facebook.trim(),
      instagram: data.instagram.trim(),
      x: data.x.trim(),
      flipbook: data.flipbook.trim(),
    };
    await prisma.domainDefaults.upsert({
      where: { domain: clean },
      create: { domain: clean, ...payload },
      update: payload,
    });
    revalidatePath("/admin/possabilities");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save." };
  }
}

/**
 * Apply a domain's standard details to every account on it: pre-fill the
 * company and add any missing standard links. Never overwrites a person's
 * own company or duplicates links they already have.
 */
export async function applyDomainDefaultsToAll(
  domain: string,
): Promise<AdminResult & { updated?: number }> {
  try {
    await requireAdminUser();
    const clean = domain.trim().toLowerCase().replace(/^@+/, "");
    const defaults = await getDomainDefaults(clean);
    const users = await prisma.user.findMany({
      where: { email: { endsWith: `@${clean}` } },
      select: { profile: { select: { id: true } } },
    });
    let updated = 0;
    for (const u of users) {
      if (!u.profile) continue;
      await applyDomainDefaultsToProfile(u.profile.id, defaults);
      updated++;
    }
    await recordEvent({
      type: "SECURITY",
      title: `Standard details applied to @${clean} (${updated} account${updated === 1 ? "" : "s"})`,
      meta: { domain: clean, updated },
    });
    revalidatePath("/admin/possabilities");
    revalidatePath("/dashboard");
    return { ok: true, updated };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not apply." };
  }
}

/**
 * Set up a new organisation for a user and make them its owner. Org creation
 * is sales-assisted rather than self-serve — a user gets in touch, and we
 * create it here.
 */
export async function adminCreateOrganisation(
  userId: string,
  name: string,
): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const clean = name.trim().slice(0, 80);
    if (!clean) return { ok: false, error: "Enter an organisation name." };

    const user = await prisma.user.findUnique({ where: { id: userId } });
    if (!user) return { ok: false, error: "User not found." };

    const existing = await prisma.orgMember.findUnique({ where: { userId } });
    if (existing) return { ok: false, error: "This user is already part of an organisation." };

    await prisma.organisation.create({
      data: {
        name: clean,
        company: clean,
        members: { create: { userId, role: "OWNER" } },
      },
    });
    await recordEvent({
      type: "SECURITY",
      title: `Organisation "${clean}" created for ${user.email}`,
      meta: { userId },
    });
    revalidatePath("/admin/users");
    revalidatePath("/dashboard/org");
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not create the organisation." };
  }
}

export async function setUserPlan(
  userId: string,
  plan: Plan,
): Promise<AdminResult> {
  await requireAdminUser();
  await prisma.user.update({
    where: { id: userId },
    data: {
      plan,
      proSince: plan === "PRO" ? new Date() : null,
    },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

/** Manually grant Pro. durationDays = null → lifetime; complimentary → free grant. */
export async function grantPro(
  userId: string,
  durationDays: number | null,
  complimentary: boolean,
): Promise<AdminResult> {
  await requireAdminUser();
  const proUntil =
    durationDays && durationDays > 0
      ? new Date(Date.now() + durationDays * 24 * 60 * 60 * 1000)
      : null;
  await prisma.user.update({
    where: { id: userId },
    data: {
      plan: "PRO",
      proSince: new Date(),
      proUntil,
      proComplimentary: complimentary,
    },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

export async function revokePro(userId: string): Promise<AdminResult> {
  await requireAdminUser();
  await prisma.user.update({
    where: { id: userId },
    data: { plan: "FREE", proUntil: null, proComplimentary: false },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

export async function setUserRole(
  userId: string,
  role: Role,
): Promise<AdminResult> {
  const admin = await requireAdminUser();
  if (admin.id === userId && role !== "ADMIN") {
    return { ok: false, error: "You cannot remove your own admin access." };
  }
  await prisma.user.update({ where: { id: userId }, data: { role } });
  await recordEvent({
    type: "SECURITY",
    severity: "warning",
    title: `Role changed to ${role}`,
    message: `by admin ${admin.email}`,
    meta: { userId, role, byAdmin: admin.id },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

export async function deleteUser(userId: string): Promise<AdminResult> {
  const admin = await requireAdminUser();
  if (admin.id === userId) {
    return { ok: false, error: "You cannot delete your own account." };
  }
  await prisma.user.delete({ where: { id: userId } });
  await recordEvent({
    type: "SECURITY",
    severity: "warning",
    title: "User account deleted",
    message: `by admin ${admin.email}`,
    meta: { userId, byAdmin: admin.id },
  });
  revalidatePath("/admin/users");
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/*  NFC cards                                                          */
/* ------------------------------------------------------------------ */

/** Create `count` cards with guaranteed-unique codes. */
async function createUniqueCards(
  count: number,
  data: { userId?: string; orderId?: string; material?: string },
): Promise<number> {
  let made = 0;
  for (let i = 0; i < count; i++) {
    // Retry on the (extremely unlikely) code collision.
    for (let attempt = 0; attempt < 6; attempt++) {
      try {
        await prisma.card.create({
          data: {
            code: generateCardCode(),
            userId: data.userId ?? null,
            orderId: data.orderId ?? null,
            material: data.material ?? "",
            claimedAt: data.userId ? new Date() : null,
          },
        });
        made++;
        break;
      } catch {
        // unique constraint hit — try a fresh code
      }
    }
  }
  return made;
}

/**
 * Generate the NFC card(s) for an order. They are pre-assigned to the order's
 * customer so a tap immediately opens their profile (no claim step needed).
 */
export async function generateCardsForOrder(
  orderId: string,
  count: number,
): Promise<AdminResult> {
  await requireAdminUser();
  const order = await prisma.order.findUnique({ where: { id: orderId } });
  if (!order) return { ok: false, error: "Order not found." };

  const n = Math.max(1, Math.min(50, Math.floor(count)));
  const made = await createUniqueCards(n, {
    userId: order.userId,
    orderId: order.id,
    material: order.material,
  });
  if (!made) return { ok: false, error: "Could not generate cards." };

  revalidatePath(`/admin/orders/${orderId}`);
  revalidatePath("/admin/cards");
  return { ok: true };
}

/** Generate blank stock cards (unassigned — customers self-activate). */
export async function generateBlankCards(count: number): Promise<AdminResult> {
  await requireAdminUser();
  const n = Math.max(1, Math.min(200, Math.floor(count)));
  const made = await createUniqueCards(n, {});
  if (!made) return { ok: false, error: "Could not generate cards." };
  revalidatePath("/admin/cards");
  return { ok: true };
}

export async function setCardEncoded(
  cardId: string,
  encoded: boolean,
): Promise<AdminResult> {
  await requireAdminUser();
  await prisma.card.update({ where: { id: cardId }, data: { encoded } });
  revalidatePath("/admin/cards");
  const card = await prisma.card.findUnique({ where: { id: cardId } });
  if (card?.orderId) revalidatePath(`/admin/orders/${card.orderId}`);
  return { ok: true };
}

export async function adminDeleteCard(cardId: string): Promise<AdminResult> {
  await requireAdminUser();
  const card = await prisma.card.findUnique({ where: { id: cardId } });
  await prisma.card.delete({ where: { id: cardId } });
  revalidatePath("/admin/cards");
  if (card?.orderId) revalidatePath(`/admin/orders/${card.orderId}`);
  return { ok: true };
}

/* ---------------------- Manual users + invitations ----------------------- */

async function uniqueUsername(base: string): Promise<string> {
  const root = slugify(base) || "user";
  let candidate = root;
  let n = 0;
  for (;;) {
    const exists = await prisma.profile.findUnique({ where: { username: candidate } });
    if (!exists) return candidate;
    n += 1;
    candidate = `${root}${n}`;
  }
}

const ORG_ROLES: OrgRole[] = ["OWNER", "ADMIN", "MEMBER"];

const createUserSchema = z.object({
  name: z.string().trim().min(2, "Enter their name.").max(60),
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  jobTitle: z.string().trim().max(80).optional().default(""),
  phone: z.string().trim().max(40).optional().default(""),
  orgId: z.string().trim().optional().default(""),
  orgRole: z.enum(["OWNER", "ADMIN", "MEMBER"]).optional().default("MEMBER"),
  sendInvite: z.boolean().optional().default(false),
});

export type AdminCreateUserInput = z.input<typeof createUserSchema>;
export type AdminCreateUserResult = AdminResult & { invited?: boolean; inviteError?: string };

/**
 * Admin creates an account on someone's behalf so their card can be started
 * (and printed) before they've logged in. They get a random password they never
 * see; the invitation email lets them set their own and finish the profile.
 */
export async function adminCreateUser(
  input: AdminCreateUserInput,
): Promise<AdminCreateUserResult> {
  try {
    const admin = await requireAdminUser();
    const parsed = createUserSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
    }
    const { name, email, jobTitle, phone, orgId, orgRole, sendInvite } = parsed.data;

    if (await prisma.user.findUnique({ where: { email } })) {
      return { ok: false, error: "An account with that email already exists." };
    }
    const org = orgId ? await prisma.organisation.findUnique({ where: { id: orgId } }) : null;
    if (orgId && !org) return { ok: false, error: "That organisation no longer exists." };

    const username = await uniqueUsername(name);
    const user = await prisma.user.create({
      data: {
        name,
        email,
        passwordHash: await hashPassword(crypto.randomBytes(24).toString("base64url")),
        profile: { create: { username, email, jobTitle, phone } },
        ...(org ? { orgMembership: { create: { orgId: org.id, role: orgRole } } } : {}),
      },
    });

    if (org) {
      await syncProfileToOrg(user.id, org.id);
    } else {
      // Same as self sign-up: pre-fill the email domain's standard details.
      try {
        const defaults = await getDomainDefaults(email.slice(email.lastIndexOf("@") + 1));
        if (hasDomainDefaults(defaults)) {
          const prof = await prisma.profile.findUnique({ where: { userId: user.id }, select: { id: true } });
          if (prof) await applyDomainDefaultsToProfile(prof.id, defaults, { overwriteCompany: true });
        }
      } catch (e) {
        console.error("adminCreateUser: could not apply domain defaults", e);
      }
    }

    await recordEvent({
      type: "USER_REGISTERED",
      title: `Account created by admin: ${name}`,
      message: `${email} (by ${admin.email})`,
      meta: { userId: user.id, email, byAdmin: admin.id, orgId: org?.id ?? null },
    });

    let invited = false;
    let inviteError: string | undefined;
    if (sendInvite) {
      const res = await sendInviteFor(user.id);
      invited = res.ok;
      inviteError = res.error;
    }

    revalidatePath("/admin/users");
    revalidatePath("/dashboard/org");
    return { ok: true, invited, inviteError };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not create the account." };
  }
}

async function sendInviteFor(userId: string): Promise<AdminResult> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { orgMembership: { include: { org: { select: { name: true } } } } },
  });
  if (!user) return { ok: false, error: "User not found." };
  const token = await createResetToken(user.id, INVITE_TTL_MS);
  const setupUrl = `${appUrl()}/reset-password?invite=1&token=${encodeURIComponent(token)}`;
  const res = await sendAccountInvite({
    email: user.email,
    name: user.name,
    setupUrl,
    orgName: user.orgMembership?.org.name ?? null,
    userId: user.id,
  });
  if (!res.ok) return { ok: false, error: res.error ?? "The email could not be sent." };
  await prisma.user.update({ where: { id: user.id }, data: { invitedAt: new Date() } });
  await recordEvent({
    type: "SECURITY",
    title: `Account invitation sent to ${user.email}`,
    meta: { userId: user.id },
  });
  return { ok: true };
}

/**
 * Email someone a 7-day link to set their password and finish their card.
 * Sending again replaces any earlier link, so only the newest one works.
 */
export async function adminSendInvite(userId: string): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const res = await sendInviteFor(userId);
    revalidatePath("/admin/users");
    return res;
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not send the invitation." };
  }
}

/**
 * Put a user into an organisation (applying its branding and shared links),
 * move them to another one, change their org role, or take them out (orgId null).
 */
export async function adminSetUserOrganisation(
  userId: string,
  orgId: string | null,
  role: OrgRole = "MEMBER",
): Promise<AdminResult> {
  try {
    const admin = await requireAdminUser();
    if (!ORG_ROLES.includes(role)) return { ok: false, error: "Invalid organisation role." };
    const user = await prisma.user.findUnique({
      where: { id: userId },
      include: { orgMembership: true },
    });
    if (!user) return { ok: false, error: "User not found." };
    const current = user.orgMembership;

    // Don't leave a team with members but nobody able to manage it.
    if (current && current.role === "OWNER" && (orgId !== current.orgId || role !== "OWNER")) {
      const [owners, members] = await Promise.all([
        prisma.orgMember.count({ where: { orgId: current.orgId, role: "OWNER" } }),
        prisma.orgMember.count({ where: { orgId: current.orgId } }),
      ]);
      if (owners === 1 && members > 1) {
        return {
          ok: false,
          error: "This user is the only owner of their organisation. Make another member an owner first.",
        };
      }
    }

    if (!orgId) {
      if (!current) return { ok: true };
      await prisma.orgMember.delete({ where: { id: current.id } });
      await applyLinksToMember(userId, []); // drop the org's locked links
    } else {
      const org = await prisma.organisation.findUnique({ where: { id: orgId }, select: { id: true } });
      if (!org) return { ok: false, error: "That organisation no longer exists." };
      if (current && current.orgId === orgId) {
        await prisma.orgMember.update({ where: { id: current.id }, data: { role } });
      } else {
        await prisma.$transaction([
          ...(current ? [prisma.orgMember.delete({ where: { id: current.id } })] : []),
          prisma.orgMember.create({ data: { orgId, userId, role } }),
        ]);
        await syncProfileToOrg(userId, orgId);
      }
    }

    await recordEvent({
      type: "SECURITY",
      title: orgId
        ? `${user.email} assigned to an organisation by admin`
        : `${user.email} removed from their organisation by admin`,
      meta: { userId, orgId, role, byAdmin: admin.id },
    });
    revalidatePath("/admin/users");
    revalidatePath("/dashboard/org");
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not update the organisation." };
  }
}

/**
 * Email a user the standard 60-minute "choose a new password" link. Admins never
 * see or set the password themselves. Any earlier reset/invite link stops working.
 */
export async function adminSendPasswordReset(userId: string): Promise<AdminResult> {
  try {
    const admin = await requireAdminUser();
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true },
    });
    if (!user) return { ok: false, error: "User not found." };
    const token = await createResetToken(user.id);
    const resetUrl = `${appUrl()}/reset-password?token=${encodeURIComponent(token)}`;
    const built = passwordResetEmail({ name: user.name, resetUrl });
    const res = await sendEmail({ to: user.email, ...built, type: "PASSWORD_RESET", userId: user.id });
    if (!res.ok) return { ok: false, error: res.error ?? "The email could not be sent." };
    await recordEvent({
      type: "SECURITY",
      title: `Password reset email sent to ${user.email} by admin`,
      meta: { userId: user.id, byAdmin: admin.id },
    });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not send the reset email." };
  }
}
