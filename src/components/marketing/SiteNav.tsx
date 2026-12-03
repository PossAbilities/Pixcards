import Link from "next/link";
import { Logo } from "@/components/Logo";
import { NavAuth } from "./NavAuth";

// No session lookup here: that would make every marketing page render per
// request. NavAuth fills in the logged-in state on the client instead.
export function SiteNav() {
  return (
    <header className="sticky top-0 z-50 h-20 glass backdrop-blur-md border-b border-black/5">
      <div className="max-w-[1200px] mx-auto h-full px-4 md:px-12 flex items-center justify-between">
        <Logo />
        <nav aria-label="Main" className="hidden md:flex items-center gap-9 text-sm font-semibold">
          <Link href="/#features" className="text-muted hover:text-primary transition-colors">
            Features
          </Link>
          <Link href="/#how" className="text-muted hover:text-primary transition-colors">
            How it works
          </Link>
          <Link href="/pricing" className="text-muted hover:text-primary transition-colors">
            Pricing
          </Link>
        </nav>
        <NavAuth />
      </div>
    </header>
  );
}
