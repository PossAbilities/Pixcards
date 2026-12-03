"use client";

import { useSearchParams } from "next/navigation";
import { Notice } from "@/components/Notice";

/** Shown on the landing page after account deletion redirects to /?deleted=1. */
export function DeletedNotice() {
  if (useSearchParams().get("deleted") !== "1") return null;
  return (
    <div className="mx-auto max-w-[1200px] px-4 pt-6 md:px-12">
      <Notice>
        Your account and its data have been deleted. Thanks for using
        Pixcards.
      </Notice>
    </div>
  );
}
