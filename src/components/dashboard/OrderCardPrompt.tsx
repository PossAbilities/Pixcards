"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Icon } from "@/components/Icon";
import { buttonClass } from "@/components/ui";

/**
 * Onboarding nudge to order a physical NFC card. Shown on the dashboard for
 * people we want to end up with a card in hand — staff on a free-card domain
 * (e.g. PossAbilities) and paid members — until they've placed their first
 * order. Plain free-plan members never see it; for them this step is optional,
 * so the decision not to render is made by the caller.
 *
 * Dismissible for the browser session (like the profile nudge), so it steps
 * out of the way but reappears next sign-in until a card is actually ordered.
 */
export function OrderCardPrompt({
  free,
  orderHref,
}: {
  /** Staff free-card domain: the card costs them nothing. */
  free: boolean;
  orderHref: string;
}) {
  const [hidden, setHidden] = useState(true);

  useEffect(() => {
    try {
      setHidden(sessionStorage.getItem("pc-order-prompt") === "dismissed");
    } catch {
      setHidden(false);
    }
  }, []);

  if (hidden) return null;

  function dismiss() {
    try {
      sessionStorage.setItem("pc-order-prompt", "dismissed");
    } catch {
      /* ignore */
    }
    setHidden(true);
  }

  return (
    <div className="mb-6 rounded-2xl border border-primary/25 bg-primary/5 px-4 py-4">
      <div className="flex items-start gap-3">
        <Icon name="contactless" className="mt-0.5 text-[22px] text-primary" />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold text-ink">
            {free ? "Claim your free staff card" : "Get your tap-to-share card"}
          </p>
          <p className="mt-0.5 text-sm text-muted">
            {free
              ? "Your physical NFC card is free — design it and place your order so people can tap to get your details. There's nothing to pay."
              : "Order your physical NFC card so people can tap it to open your profile — no app needed."}
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <Link href={orderHref} className={buttonClass("primary", "sm")}>
              <Icon name="badge" className="text-[16px]" />
              {free ? "Order my free card" : "Order my card"}
            </Link>
            <button
              type="button"
              onClick={dismiss}
              className="text-xs font-semibold text-muted hover:text-ink"
            >
              Maybe later
            </button>
          </div>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-muted hover:bg-black/5 hover:text-ink"
        >
          <Icon name="close" className="text-[18px]" />
        </button>
      </div>
    </div>
  );
}
