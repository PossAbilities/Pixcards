"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getSessionUser } from "@/lib/auth";
import { platform } from "@/lib/constants";
import { slugify } from "@/lib/utils";
import { recordEvent } from "@/lib/events";
import {
  getDomainDefaults,
  applyDomainDefaultsToProfile,
  hasDomainDefaults,
} from "@/lib/domain-defaults";

/**
 * Admin-side profile editing. Mirrors the user's own profile actions in
 * actions/profile.ts, but each action takes a target userId and is gated on an
 * admin session — so an admin can fix up anyone's details and links (e.g. add
 * the standard PossAbilities links a staff member is missing). Plan limits and
 * org locks that constrain a user editing their own card don't apply here:
 * the admin is doing it deliberately on their behalf.
 */

async function requireAdminUser() {
  const user = await getSessionUser();
  if (!user || user.role !== "ADMIN") throw new Error("Forbidden");
  return user;
}

export type AdminResult = { ok: boolean; error?: string };

async function targetProfile(userId: string) {
  return prisma.profile.findUnique({ where: { userId } });
}

const profileFieldsSchema = z.object({
  name: z.string().trim().min(1, "Enter a name.").max(60, "Name can be up to 60 characters."),
  username: z
    .string()
    .trim()
    .min(3, "Username needs at least 3 characters.")
    .max(32, "Username can be up to 32 characters."),
  jobTitle: z.string().trim().max(80, "Job title can be up to 80 characters.").optional().default(""),
  company: z.string().trim().max(80, "Company can be up to 80 characters.").optional().default(""),
  bio: z.string().trim().max(300, "Bio can be up to 300 characters.").optional().default(""),
  location: z.string().trim().max(80, "Location can be up to 80 characters.").optional().default(""),
  phone: z.string().trim().max(40, "Phone can be up to 40 characters.").optional().default(""),
  email: z.string().trim().max(120, "Email can be up to 120 characters.").optional().default(""),
});

export type AdminProfileFields = z.input<typeof profileFieldsSchema>;

/** Edit a user's account name + profile text fields + username. */
export async function adminUpdateProfile(
  userId: string,
  input: AdminProfileFields,
): Promise<AdminResult> {
  try {
    const admin = await requireAdminUser();
    const profile = await targetProfile(userId);
    if (!profile) return { ok: false, error: "That user has no profile yet." };

    const parsed = profileFieldsSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Check the details and try again." };
    }
    const d = parsed.data;
    const username = slugify(d.username);
    if (username.length < 3) {
      return { ok: false, error: "Username must be at least 3 characters." };
    }
    const clash = await prisma.profile.findFirst({
      where: { username, NOT: { id: profile.id } },
    });
    if (clash) return { ok: false, error: "That username is already taken." };

    await prisma.$transaction([
      prisma.user.update({ where: { id: userId }, data: { name: d.name } }),
      prisma.profile.update({
        where: { id: profile.id },
        data: {
          username,
          jobTitle: d.jobTitle,
          company: d.company,
          bio: d.bio,
          location: d.location,
          phone: d.phone,
          email: d.email,
        },
      }),
    ]);

    await recordEvent({
      type: "SECURITY",
      title: `Profile edited by admin for ${profile.username}`,
      message: `by ${admin.email}`,
      meta: { userId, byAdmin: admin.id },
    });

    revalidatePath(`/u/${username}`);
    if (profile.username !== username) revalidatePath(`/u/${profile.username}`);
    revalidatePath(`/admin/users/${userId}`);
    revalidatePath("/admin/users");
    revalidatePath("/dashboard");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not save the profile." };
  }
}

const linkSchema = z.object({
  platform: z.string().min(1, "Choose a link type."),
  label: z.string().trim().min(1, "Give the link a label.").max(60, "Labels can be up to 60 characters."),
  url: z.string().trim().min(1, "Enter the link address.").max(300, "That link is too long."),
});

export type AdminLinkInput = z.input<typeof linkSchema>;

function normalizeUrl(platformId: string, raw: string): string {
  const p = platform(platformId);
  const value = raw.trim();
  if (p.prefix && !value.startsWith(p.prefix)) return `${p.prefix}${value}`;
  if (
    !p.prefix &&
    !/^https?:\/\//i.test(value) &&
    !value.startsWith("mailto:") &&
    !value.startsWith("tel:")
  ) {
    return `https://${value}`;
  }
  return value;
}

async function revalidateProfile(userId: string, username: string) {
  revalidatePath(`/u/${username}`);
  revalidatePath(`/admin/users/${userId}`);
  revalidatePath("/dashboard");
}

/** Add a link to a user's profile (no free-plan limit — admin override). */
export async function adminAddLink(
  userId: string,
  input: AdminLinkInput,
): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const profile = await targetProfile(userId);
    if (!profile) return { ok: false, error: "That user has no profile yet." };
    const parsed = linkSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid link." };
    }
    const count = await prisma.link.count({ where: { profileId: profile.id } });
    const p = platform(parsed.data.platform);
    await prisma.link.create({
      data: {
        profileId: profile.id,
        platform: parsed.data.platform,
        label: parsed.data.label,
        url: normalizeUrl(parsed.data.platform, parsed.data.url),
        icon: p.icon,
        position: count,
      },
    });
    await revalidateProfile(userId, profile.username);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not add the link." };
  }
}

/** Edit one of a user's links (admin can edit org-locked links too). */
export async function adminUpdateLink(
  userId: string,
  linkId: string,
  input: AdminLinkInput,
): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const profile = await targetProfile(userId);
    if (!profile) return { ok: false, error: "That user has no profile yet." };
    const link = await prisma.link.findFirst({
      where: { id: linkId, profileId: profile.id },
    });
    if (!link) return { ok: false, error: "Link not found." };
    const parsed = linkSchema.safeParse(input);
    if (!parsed.success) {
      return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid link." };
    }
    const p = platform(parsed.data.platform);
    await prisma.link.update({
      where: { id: linkId },
      data: {
        platform: parsed.data.platform,
        label: parsed.data.label,
        url: normalizeUrl(parsed.data.platform, parsed.data.url),
        icon: p.icon,
      },
    });
    await revalidateProfile(userId, profile.username);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not update the link." };
  }
}

/** Remove one of a user's links (admin can remove org-locked links too). */
export async function adminDeleteLink(
  userId: string,
  linkId: string,
): Promise<AdminResult> {
  try {
    await requireAdminUser();
    const profile = await targetProfile(userId);
    if (!profile) return { ok: false, error: "That user has no profile yet." };
    await prisma.link.deleteMany({ where: { id: linkId, profileId: profile.id } });
    await revalidateProfile(userId, profile.username);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not delete the link." };
  }
}

/**
 * Apply the user's email-domain standard details (company + website/socials,
 * e.g. the PossAbilities links) to just this one profile. Adds any missing
 * standard links and fills a blank company; never duplicates links they
 * already have or overwrites a company they've set.
 */
export async function adminApplyStandardDetails(
  userId: string,
): Promise<AdminResult> {
  try {
    const admin = await requireAdminUser();
    const [user, profile] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { email: true } }),
      targetProfile(userId),
    ]);
    if (!user) return { ok: false, error: "User not found." };
    if (!profile) return { ok: false, error: "That user has no profile yet." };

    const domain = user.email.slice(user.email.lastIndexOf("@") + 1);
    const defaults = await getDomainDefaults(domain);
    if (!hasDomainDefaults(defaults)) {
      return {
        ok: false,
        error: `No standard details are saved for @${domain}. Set them up under Admin → PossAbilities first.`,
      };
    }
    await applyDomainDefaultsToProfile(profile.id, defaults);
    await recordEvent({
      type: "SECURITY",
      title: `Standard @${domain} details applied to ${profile.username} by admin`,
      meta: { userId, byAdmin: admin.id },
    });
    await revalidateProfile(userId, profile.username);
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Could not apply the standard details." };
  }
}
