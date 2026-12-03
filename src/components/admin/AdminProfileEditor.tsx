"use client";

import { useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { Card, SectionHeading, buttonClass } from "@/components/ui";
import { PLATFORMS } from "@/lib/constants";
import type {
  AdminProfileFields,
  AdminLinkInput,
  AdminResult,
} from "@/lib/actions/admin-profile";

type EditorLink = {
  id: string;
  platform: string;
  label: string;
  url: string;
  orgLocked: boolean;
};

const FIELD_LABELS: { key: keyof AdminProfileFields; label: string; full?: boolean; textarea?: boolean }[] = [
  { key: "name", label: "Name" },
  { key: "username", label: "Username" },
  { key: "jobTitle", label: "Job title" },
  { key: "company", label: "Company" },
  { key: "phone", label: "Phone" },
  { key: "email", label: "Contact email" },
  { key: "location", label: "Location" },
  { key: "bio", label: "Bio", full: true, textarea: true },
];

const inputClass =
  "mt-1 w-full rounded-lg border border-outline bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/30";

export function AdminProfileEditor({
  initial,
  links: initialLinks,
  standardLabel,
  saveProfile: saveProfileAction,
  addLink: addLinkAction,
  updateLink: updateLinkAction,
  deleteLink: deleteLinkAction,
  applyStandard: applyStandardAction,
}: {
  initial: AdminProfileFields;
  links: EditorLink[];
  /** Domain whose standard links can be applied (e.g. "possabilities.org.uk"), or null. */
  standardLabel: string | null;
  saveProfile: (fields: AdminProfileFields) => Promise<AdminResult>;
  addLink: (input: AdminLinkInput) => Promise<AdminResult>;
  updateLink: (linkId: string, input: AdminLinkInput) => Promise<AdminResult>;
  deleteLink: (linkId: string) => Promise<AdminResult>;
  applyStandard: () => Promise<AdminResult>;
}) {
  const [fields, setFields] = useState<AdminProfileFields>(initial);
  const [links, setLinks] = useState<EditorLink[]>(initialLinks);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  // New-link draft
  const [draft, setDraft] = useState<AdminLinkInput>({ platform: "website", label: "", url: "" });

  function flash(res: AdminResult, okMsg: string) {
    if (res.ok) {
      setError(null);
      setNotice(okMsg);
    } else {
      setNotice(null);
      setError(res.error ?? "Something went wrong.");
    }
  }

  function set<K extends keyof AdminProfileFields>(key: K, value: string) {
    setFields((f) => ({ ...f, [key]: value }));
  }

  function saveProfile() {
    startTransition(async () => flash(await saveProfileAction(fields), "Profile saved."));
  }

  function applyStandard() {
    startTransition(async () => {
      const res = await applyStandardAction();
      flash(res, "Standard links & company applied.");
      // The server added links; reflect them without a full reload isn't
      // possible here, so prompt a refresh.
      if (res.ok) window.location.reload();
    });
  }

  function addLink() {
    if (!draft.label.trim() || !draft.url.trim()) {
      setError("Give the new link a label and address.");
      return;
    }
    startTransition(async () => {
      const res = await addLinkAction(draft);
      flash(res, "Link added.");
      if (res.ok) window.location.reload();
    });
  }

  function saveLink(link: EditorLink) {
    startTransition(async () => {
      flash(
        await updateLinkAction(link.id, {
          platform: link.platform,
          label: link.label,
          url: link.url,
        }),
        "Link saved.",
      );
    });
  }

  function removeLink(link: EditorLink) {
    if (!confirm(`Remove the "${link.label}" link?`)) return;
    startTransition(async () => {
      const res = await deleteLinkAction(link.id);
      flash(res, "Link removed.");
      if (res.ok) setLinks((ls) => ls.filter((l) => l.id !== link.id));
    });
  }

  function setLink(id: string, patch: Partial<EditorLink>) {
    setLinks((ls) => ls.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  }

  return (
    <div className="space-y-6">
      {(notice || error) && (
        <div
          role={error ? "alert" : "status"}
          className={
            error
              ? "rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700"
              : "rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800"
          }
        >
          {error ?? notice}
        </div>
      )}

      <Card className="p-6">
        <SectionHeading icon="badge" title="Profile details" />
        <div className="grid gap-4 sm:grid-cols-2">
          {FIELD_LABELS.map((f) => (
            <label key={f.key} className={f.full ? "sm:col-span-2" : undefined}>
              <span className="text-xs font-semibold uppercase tracking-wide text-faint">
                {f.label}
              </span>
              {f.textarea ? (
                <textarea
                  value={fields[f.key] ?? ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  rows={3}
                  className={inputClass}
                />
              ) : (
                <input
                  value={fields[f.key] ?? ""}
                  onChange={(e) => set(f.key, e.target.value)}
                  className={inputClass}
                />
              )}
            </label>
          ))}
        </div>
        <div className="mt-4 flex items-center gap-3">
          <button
            type="button"
            onClick={saveProfile}
            disabled={isPending}
            className={buttonClass("primary", "md")}
          >
            <Icon name="save" className="text-[18px]" />
            Save profile
          </button>
          <span className="text-xs text-faint">
            Saves to their account — they&apos;ll see the changes on their card.
          </span>
        </div>
      </Card>

      <Card className="p-6">
        <SectionHeading
          icon="link"
          title="Links"
          action={
            standardLabel ? (
              <button
                type="button"
                onClick={applyStandard}
                disabled={isPending}
                className={buttonClass("outline", "sm")}
                title={`Add the standard @${standardLabel} company & links this profile is missing`}
              >
                <Icon name="auto_fix_high" className="text-[16px]" />
                Add {standardLabel} standard links
              </button>
            ) : undefined
          }
        />

        {links.length === 0 ? (
          <p className="text-sm text-muted">No links yet.</p>
        ) : (
          <ul className="space-y-3">
            {links.map((link) => (
              <li
                key={link.id}
                className="rounded-xl border border-outline bg-surface-low/50 p-3"
              >
                <div className="grid gap-2 sm:grid-cols-[150px_1fr_1fr_auto] sm:items-center">
                  <select
                    value={link.platform}
                    onChange={(e) => setLink(link.id, { platform: e.target.value })}
                    className="rounded-lg border border-outline bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-primary"
                  >
                    {PLATFORMS.map((p) => (
                      <option key={p.id} value={p.id}>{p.label}</option>
                    ))}
                  </select>
                  <input
                    value={link.label}
                    onChange={(e) => setLink(link.id, { label: e.target.value })}
                    placeholder="Label"
                    className="rounded-lg border border-outline bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-primary"
                  />
                  <input
                    value={link.url}
                    onChange={(e) => setLink(link.id, { url: e.target.value })}
                    placeholder="https://…"
                    className="rounded-lg border border-outline bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-primary"
                  />
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => saveLink(link)}
                      disabled={isPending}
                      className={buttonClass("outline", "sm")}
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => removeLink(link)}
                      disabled={isPending}
                      aria-label="Remove link"
                      className="grid h-8 w-8 place-items-center rounded-lg text-red-600 hover:bg-red-50"
                    >
                      <Icon name="delete" className="text-[18px]" />
                    </button>
                  </div>
                </div>
                {link.orgLocked && (
                  <p className="mt-1.5 text-[11px] text-amber-700">
                    Organisation-managed link — editing here overrides it for this user.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}

        <div className="mt-4 rounded-xl border border-dashed border-outline p-3">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-faint">
            Add a link
          </p>
          <div className="grid gap-2 sm:grid-cols-[150px_1fr_1fr_auto] sm:items-center">
            <select
              value={draft.platform}
              onChange={(e) => setDraft((d) => ({ ...d, platform: e.target.value }))}
              className="rounded-lg border border-outline bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-primary"
            >
              {PLATFORMS.map((p) => (
                <option key={p.id} value={p.id}>{p.label}</option>
              ))}
            </select>
            <input
              value={draft.label}
              onChange={(e) => setDraft((d) => ({ ...d, label: e.target.value }))}
              placeholder="Label"
              className="rounded-lg border border-outline bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-primary"
            />
            <input
              value={draft.url}
              onChange={(e) => setDraft((d) => ({ ...d, url: e.target.value }))}
              placeholder="https://…"
              className="rounded-lg border border-outline bg-surface px-2.5 py-1.5 text-sm text-ink outline-none focus:border-primary"
            />
            <button
              type="button"
              onClick={addLink}
              disabled={isPending}
              className={buttonClass("primary", "sm")}
            >
              <Icon name="add" className="text-[16px]" />
              Add
            </button>
          </div>
        </div>
      </Card>
    </div>
  );
}
