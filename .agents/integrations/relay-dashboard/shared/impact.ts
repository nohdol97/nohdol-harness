// Freshness of a confirm record's impact measurement (spec R19, D13), shared by the server gate and the client buttons.

export const IMPACT_MAX_AGE_MS = 10 * 60_000;
/** Clock skew tolerated ahead of now; a time further ahead is mislabelled (e.g. local time with a UTC suffix). */
export const FUTURE_SKEW_MS = 60_000;

export type ImpactAge = "fresh" | "old" | "future";

/** "old" past 10 minutes, "future" more than 60 s ahead; an unparsable time counts as old. Only "fresh" may be approved. */
export function impactAge(impactCheckedAt: string, now: number): ImpactAge {
  const age = now - Date.parse(impactCheckedAt);
  if (Number.isNaN(age) || age > IMPACT_MAX_AGE_MS) return "old";
  return age < -FUTURE_SKEW_MS ? "future" : "fresh";
}
