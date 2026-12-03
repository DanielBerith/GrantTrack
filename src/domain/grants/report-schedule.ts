import { addDays, addMonths, minDate, type DateOnly } from "../common/dates.js";

export interface ReportingPeriod {
  from: DateOnly;
  to: DateOnly;
  dueOn: DateOnly;
}

/** The reporting periods of a grant. The last one ends with the grant, however short it is. */
export function reportingPeriods(startsOn: DateOnly, endsOn: DateOnly, everyMonths: number, daysToReport: number): ReportingPeriod[] {
  const periods: ReportingPeriod[] = [];
  for (let from = startsOn; from <= endsOn;) {
    const next = addMonths(startsOn, (periods.length + 1) * everyMonths);
    const to = minDate(addDays(next, -1), endsOn);
    periods.push({ from, to, dueOn: addDays(to, daysToReport) });
    from = next;
  }
  return periods;
}
