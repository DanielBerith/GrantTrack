import { dateOf, type DateOnly } from "../common/dates.js";
import { AggregateRoot, type DomainEvent } from "../common/entity.js";
import { BusinessRuleError } from "../common/errors.js";
import { Guard } from "../common/guard.js";
import { StatusTransitions } from "../common/status-transitions.js";
import type { Grant } from "./grant.js";

export const ReportStatuses = ["Pending", "Overdue", "Submitted"] as const;
export type ReportStatus = (typeof ReportStatuses)[number];

export interface ReportState {
  id: number;
  version: number;
  grantId: number;
  title: string;
  dueOn: DateOnly;
  status: ReportStatus;
  submittedOn: DateOnly | null;
  submittedBy: string | null;
  /** Why the funder wants it again. */
  returnReason: string | null;
}

export interface ReportOverdue extends DomainEvent {
  readonly type: "ReportOverdue";
  readonly reportId: number;
  readonly grantId: number;
  readonly title: string;
  readonly dueOn: DateOnly;
}

/** A report the funder expects by some date. */
export class GrantReport extends AggregateRoot {
  static readonly TitleMaxLength = 200;
  static readonly ReasonMaxLength = 500;
  static readonly Transitions = new StatusTransitions<ReportStatus>("Report", ReportStatuses)
    .allow("Pending", "Overdue", "Submitted")
    .allow("Overdue", "Pending", "Submitted")
    .allow("Submitted", "Pending");

  readonly state: Readonly<ReportState>;
  readonly #state: ReportState;

  private constructor(state: ReportState) {
    super(state.id, state.version);
    this.#state = { ...state };
    this.state = this.#state;
  }

  static plan(grant: Grant, title: string, dueOn: DateOnly): GrantReport {
    grant.ensureOpen();
    if (dueOn < grant.state.startsOn) {
      throw new BusinessRuleError("due_before_start", `The grant starts on ${grant.state.startsOn}, so no report is due before that.`);
    }
    return new GrantReport({
      id: 0,
      version: 0,
      grantId: grant.id,
      title: Guard.text(title, "Title", GrantReport.TitleMaxLength),
      dueOn,
      status: "Pending",
      submittedOn: null,
      submittedBy: null,
      returnReason: null,
    });
  }

  static restore(state: ReportState): GrantReport {
    return new GrantReport(state);
  }

  /** An overdue report that gets more time is no longer overdue. */
  reschedule(dueOn: DateOnly, now: Date): void {
    if (this.#state.status === "Submitted") {
      throw new BusinessRuleError("report_submitted", "The report was already submitted.");
    }
    this.#state.dueOn = dueOn;
    if (this.#state.status === "Overdue" && dueOn >= dateOf(now)) {
      this.#moveTo("Pending");
    }
  }

  submit(actor: string, now: Date): void {
    this.#moveTo("Submitted");
    Object.assign(this.#state, { submittedOn: dateOf(now), submittedBy: actor });
  }

  /** The funder wants changes by another date. */
  return(reason: string, dueOn: DateOnly, now: Date): void {
    const returnReason = Guard.text(reason, "Reason", GrantReport.ReasonMaxLength);
    if (dueOn < dateOf(now)) {
      throw new BusinessRuleError("due_in_past", `${dueOn} has passed.`);
    }
    if (this.#state.status !== "Submitted") {
      throw new BusinessRuleError("report_not_submitted", "Only a submitted report can be returned.");
    }
    this.#moveTo("Pending");
    Object.assign(this.#state, { submittedOn: null, submittedBy: null, returnReason, dueOn });
  }

  flagOverdue(now: Date): void {
    const { dueOn, grantId, title } = this.#state;
    if (dueOn < dateOf(now)) {
      this.#moveTo("Overdue");
      this.raise((): ReportOverdue => ({ type: "ReportOverdue", occurredAt: now, reportId: this.id, grantId, title, dueOn }));
    }
  }

  #moveTo(status: ReportStatus): void {
    GrantReport.Transitions.ensureCanTransition(this.#state.status, status);
    this.#state.status = status;
  }
}
