import { z } from "zod";
import { BusinessRuleError } from "../../domain/common/errors.js";
import { GrantReport, ReportStatuses, type ReportState } from "../../domain/grants/grant-report.js";
import { reportingPeriods } from "../../domain/grants/report-schedule.js";
import { mapPage, type Paged } from "../common/paging.js";
import { date, integer, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type Tx } from "../repositories.js";
import { grantWith } from "./grant-service.js";

const planRequest = object({ title: text(GrantReport.TitleMaxLength), dueOn: date() });

const scheduleRequest = object({ everyMonths: integer(1, 24), daysToReport: integer(0, 180) });

const rescheduleRequest = object({ dueOn: date() });

const returnRequest = object({ reason: text(GrantReport.ReasonMaxLength), dueOn: date() });

const reportQuery = z.object({
  grantId: query.id(),
  status: query.oneOf(ReportStatuses),
  dueBy: query.date(),
  ...pagingShape,
});

export interface ReportDto extends Omit<ReportState, "version"> {
  grantCode: string;
}

/** The reports that funders expect. */
export class ReportService {
  readonly #uow: AppUnitOfWork;

  constructor(uow: AppUnitOfWork) {
    this.#uow = uow;
  }

  list(input: unknown): Paged<ReportDto> {
    const filter = parse(reportQuery, input);
    return this.#uow.read((tx) => mapPage(tx.reports.list(filter), (report) => reportDto(tx, report)));
  }

  get(id: number): ReportDto {
    return this.#uow.read((tx) => reportDto(tx, found(tx.reports.get(id), "Report", id)));
  }

  plan(actor: string, grantId: number, input: unknown): Promise<ReportDto> {
    const { title, dueOn } = parse(planRequest, input);
    return this.#uow.write(actor, (tx) => {
      const report = tx.reports.add(GrantReport.plan(grantWith(tx, grantId), title, dueOn));
      tx.save();
      return reportDto(tx, report);
    });
  }

  /** Plans a report for every period of a grant that has none yet. */
  schedule(actor: string, grantId: number, input: unknown): Promise<ReportDto[]> {
    const { everyMonths, daysToReport } = parse(scheduleRequest, input);
    return this.#uow.write(actor, (tx) => {
      const grant = grantWith(tx, grantId);
      if (tx.reports.ofGrant(grantId).length > 0) {
        throw new BusinessRuleError("reports_planned", `Grant ${grant.code} already has reports.`);
      }
      const { startsOn, endsOn } = grant.state;
      const reports = reportingPeriods(startsOn, endsOn, everyMonths, daysToReport).map(({ from, to, dueOn }) =>
        tx.reports.add(GrantReport.plan(grant, `Report from ${from} to ${to}`, dueOn)),
      );
      tx.save();
      return reports.map((report) => reportDto(tx, report));
    });
  }

  reschedule(actor: string, id: number, input: unknown): Promise<ReportDto> {
    const { dueOn } = parse(rescheduleRequest, input);
    return this.#change(actor, id, (report, tx) => report.reschedule(dueOn, tx.now));
  }

  submit(actor: string, id: number): Promise<ReportDto> {
    return this.#change(actor, id, (report, tx) => report.submit(tx.actor, tx.now));
  }

  return(actor: string, id: number, input: unknown): Promise<ReportDto> {
    const { reason, dueOn } = parse(returnRequest, input);
    return this.#change(actor, id, (report, tx) => report.return(reason, dueOn, tx.now));
  }

  #change(actor: string, id: number, change: (report: GrantReport, tx: Tx) => void): Promise<ReportDto> {
    return this.#uow.write(actor, (tx) => {
      const report = found(tx.reports.get(id), "Report", id);
      grantWith(tx, report.state.grantId).ensureOpen();
      change(report, tx);
      return reportDto(tx, report);
    });
  }
}

function reportDto(tx: Tx, report: GrantReport): ReportDto {
  const { version: _version, ...state } = report.state;
  return { ...state, id: report.id, grantCode: grantWith(tx, state.grantId).code };
}
