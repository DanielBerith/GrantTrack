import { daysBetween, type DateOnly } from "../common/dates.js";
import type { GrantReport } from "./grant-report.js";
import type { Grant } from "./grant.js";
import type { Tranche } from "./tranche.js";

export const AgendaKinds = ["Report", "Tranche", "GrantEnd"] as const;
export type AgendaKind = (typeof AgendaKinds)[number];

export interface AgendaItem {
  kind: AgendaKind;
  /** The id of the report, tranche or grant. */
  id: number;
  grantCode: string;
  what: string;
  dueOn: DateOnly;
  /** Negative once the date has passed. */
  daysLeft: number;
}

/** What has to happen for a grant that is active. */
export function agendaOf(grant: Grant, reports: readonly GrantReport[], tranches: readonly Tranche[], today: DateOnly): AgendaItem[] {
  if (grant.state.status !== "Active") {
    return [];
  }
  const item = (kind: AgendaKind, id: number, what: string, dueOn: DateOnly): AgendaItem => ({
    kind,
    id,
    grantCode: grant.code,
    what,
    dueOn,
    daysLeft: daysBetween(today, dueOn),
  });
  return [
    item("GrantEnd", grant.id, `${grant.state.title} ends`, grant.state.endsOn),
    ...reports.filter((report) => report.state.status !== "Submitted").map(({ id, state }) => item("Report", id, state.title, state.dueOn)),
    ...tranches
      .filter((tranche) => tranche.state.status === "Planned")
      .map(({ id, state, conditions }) => {
        const open = conditions.filter((condition) => condition.state.metOn === null).length;
        return item("Tranche", id, `Tranche ${state.sequence} of ${state.amount}, open conditions: ${open}`, state.dueOn);
      }),
  ];
}
