/**
 * Next.js instrumentation hook — runs once on server startup.
 * Starts the Ryan's Cloud Hub agent (health/security telemetry) on the Node
 * server only. Guarded so it never touches the Edge runtime, and the agent
 * itself no-ops unless HUB_URL / RC_INGEST_KEY / HUB_SITE_ID are set.
 * Also starts the daily profile-reminder sweep (off unless
 * PROFILE_REMINDERS_ENABLED=true).
 * Opens the database connection up front so the first visitor after a
 * restart doesn't pay for it.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    if (process.env.DATABASE_URL) {
      const { prisma } = await import("@/lib/db");
      prisma.$connect().catch(() => {});
    }
    const { startHubAgent } = await import("@/lib/hub-agent");
    startHubAgent();
    const { startProfileReminders } = await import("@/lib/email/profile-reminders");
    startProfileReminders();
  }
}
