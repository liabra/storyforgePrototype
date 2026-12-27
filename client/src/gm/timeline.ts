import type { Contribution, GmIntervention } from "../api";

export type TimelineItem =
  | { type: "contribution"; contribution: Contribution }
  | { type: "gm"; intervention: GmIntervention };

/**
 * Intercale les interventions du MJ entre les contributions, par date.
 * Celles qui précèdent la première contribution visible sont masquées
 * (vue spectateur limitée aux derniers textes).
 */
export function buildTimeline(visible: Contribution[], all: Contribution[], interventions: GmIntervention[] = []): TimelineItem[] {
  if (visible.length === 0) return [];
  const time = (date: string) => new Date(date).getTime();
  const from = visible[0].id === all[0]?.id ? -Infinity : time(visible[0].createdAt);
  return [
    ...visible.map((contribution) => ({ at: time(contribution.createdAt), item: { type: "contribution" as const, contribution } })),
    ...interventions
      .map((intervention) => ({ at: time(intervention.createdAt), item: { type: "gm" as const, intervention } }))
      .filter(({ at }) => at >= from),
  ]
    .sort((a, b) => a.at - b.at)
    .map(({ item }) => item);
}
