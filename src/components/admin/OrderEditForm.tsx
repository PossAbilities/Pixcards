"use client";

import { useState, useTransition } from "react";
import { Icon } from "@/components/Icon";
import { buttonClass } from "@/components/ui";
import { CARD_MATERIALS } from "@/lib/constants";
import type { AdminOrderEditInput, AdminResult } from "@/lib/actions/admin";

const inputClass =
  "mt-1 w-full rounded-lg border border-outline bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-primary focus:ring-2 focus:ring-primary/30";

export function OrderEditForm({
  initial,
  action,
}: {
  initial: AdminOrderEditInput;
  action: (input: AdminOrderEditInput) => Promise<AdminResult>;
}) {
  const [form, setForm] = useState<AdminOrderEditInput>(initial);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function set<K extends keyof AdminOrderEditInput>(key: K, value: AdminOrderEditInput[K]) {
    setForm((f) => ({ ...f, [key]: value }));
  }

  function save() {
    startTransition(async () => {
      const res = await action(form);
      if (res.ok) {
        setError(null);
        setNotice("Order updated.");
      } else {
        setNotice(null);
        setError(res.error ?? "Could not update the order.");
      }
    });
  }

  return (
    <div>
      {(notice || error) && (
        <div
          role={error ? "alert" : "status"}
          className={
            error
              ? "mb-4 rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700"
              : "mb-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-800"
          }
        >
          {error ?? notice}
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2">
        <label>
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">Name on card</span>
          <input
            value={form.cardName ?? ""}
            onChange={(e) => set("cardName", e.target.value)}
            className={inputClass}
          />
        </label>
        <label>
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">Quantity</span>
          <input
            type="number"
            min={1}
            max={500}
            value={form.quantity}
            onChange={(e) => set("quantity", e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="sm:col-span-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">Material</span>
          <select
            value={form.material}
            onChange={(e) => set("material", e.target.value)}
            className={inputClass}
          >
            {CARD_MATERIALS.map((m) => (
              <option key={m.id} value={m.id}>{m.name}</option>
            ))}
          </select>
        </label>

        <label className="sm:col-span-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">Recipient name</span>
          <input
            value={form.shipName ?? ""}
            onChange={(e) => set("shipName", e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="sm:col-span-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">Address</span>
          <input
            value={form.shipAddress ?? ""}
            onChange={(e) => set("shipAddress", e.target.value)}
            className={inputClass}
          />
        </label>
        <label>
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">City</span>
          <input
            value={form.shipCity ?? ""}
            onChange={(e) => set("shipCity", e.target.value)}
            className={inputClass}
          />
        </label>
        <label>
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">Postcode</span>
          <input
            value={form.shipPostal ?? ""}
            onChange={(e) => set("shipPostal", e.target.value)}
            className={inputClass}
          />
        </label>
        <label className="sm:col-span-2">
          <span className="text-xs font-semibold uppercase tracking-wide text-faint">Country</span>
          <input
            value={form.shipCountry ?? ""}
            onChange={(e) => set("shipCountry", e.target.value)}
            className={inputClass}
          />
        </label>
      </div>

      <div className="mt-4 flex items-center gap-3">
        <button
          type="button"
          onClick={save}
          disabled={isPending}
          className={buttonClass("primary", "md")}
        >
          <Icon name="save" className="text-[18px]" />
          Save changes
        </button>
        <span className="text-xs text-faint">
          Total recosts from material × quantity (free staff orders stay free).
        </span>
      </div>
    </div>
  );
}
