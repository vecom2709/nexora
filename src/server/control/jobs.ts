import "server-only";
import { enqueueJob, registerJobHandler, registerRecurringTask } from "@/server/jobs";
import { runDailyCheck } from "./daily-check";
import { businessDayKey, startOfBusinessDay } from "./time";

/** Tagespruefung um 07:00 Uhr (Europe/Rome). */
export const DAILY_CHECK_HOUR = 7;

registerJobHandler("control.daily_check", async ({ date }) => {
  await runDailyCheck({ date });
});

/** Je Minute aufgerufen; reiht genau einen Job je Kalendertag ein (dedupeKey), faellig um 07:00 Uhr. */
export async function scheduleDailyCheck(now: Date): Promise<void> {
  const date = businessDayKey(now);
  const runAt = new Date(startOfBusinessDay(now).getTime() + DAILY_CHECK_HOUR * 3_600_000);
  await enqueueJob("control.daily_check", { date }, { dedupeKey: `control.daily_check:${date}`, runAt: runAt > now ? runAt : now, maxAttempts: 3 });
}

registerRecurringTask("control.daily", scheduleDailyCheck);
