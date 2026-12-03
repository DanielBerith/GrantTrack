# GrantTrack

Grant management. It keeps the budget of every grant, checks expenses against it, and follows the payments and reports that were
agreed with the funder.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How the money is checked

| What | Rule |
| --- | --- |
| Budget | A grant can start once its budget lines add up to its total |
| Expense | Its date has to be within the grant, and its budget line can be overspent by the variance of the grant at most |
| Tranche | It is released once all its conditions are met, and never takes what was received over the total of the grant |
| Closing | Every report has to be submitted, and every tranche released or cancelled |

With a variance of 10%, up to 660 can be spent on a budget line of 600. The variance counts per line, so a grant can be overspent
as a whole. Its summary then shows a negative remainder.

## What is built

- **Grants** with a funder, a total, start and end dates and a budget line per category, and the statuses `Draft`, `Active`,
  `Closed` and `Cancelled`. Any other change of status is rejected with `409 Conflict`.
- **Expenses** recorded one by one or in a batch. A voided expense gives its money back to the budget line.
- **Tranches** with a due date and conditions, which are marked met one by one.
- **Reports** with a deadline, planned one by one or for every period of the grant. The funder can return one with a new date.
- **Daily job** that flags overdue reports and announces grants that end within 60 days, at start-up and then at a set time.
- **Grant summary** with the budget, spent, remaining and received, also per budget line.
- **Overviews**: an agenda of what is due, totals per funder, and spending per month and category. Expenses can be exported as
  CSV.
- **Concurrency**: every write runs in one SQLite transaction that takes the write lock before it reads, so two expenses can't
  overspend a budget line together. Saving a stale copy returns `409 Conflict`.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names, such as
  `Grant`, `BudgetLine`, `Expense`, `Tranche`, `Condition`, `GrantReport`, `Funder` and `Category`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `BudgetThresholdReached`, once a budget line is 80% spent, or another part set for the grant;
  - `TrancheReleased`, with everything received so far;
  - `ReportOverdue`, the day after a report was due;
  - `GrantEndingSoon`, 60 days before the end.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data**: a year of grants from three funders: grants, expenses, tranches and reports in every status, a budget line that is overspent
within the variance, and a grant that ends soon.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- Budget reallocation requests
- Multi-currency
- Co-funding
- Document upload
- Funder report generation
- Staff cost allocation

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries and records.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5099`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `granttrack.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5099` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `granttrack.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `DAILY_JOB_ENABLED` | `true` | Check reports and grants every day |
| `DAILY_JOB_TIME` | `03:00` | When to check them, in UTC |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database: grant 2 is active with budget lines 3 to 5, and tranche 3 waits for conditions 4
and 5.

```bash
# How a grant is doing, and what is due
curl http://localhost:5099/api/grants/2/summary
curl http://localhost:5099/api/agenda

# Record an expense. The second one is too much for its budget line
TODAY=$(date -u +%F)
curl -X POST http://localhost:5099/api/grants/2/expenses -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"budgetLineId":5,"spentOn":"'$TODAY'","amount":250,"description":"Fuel"}'
curl -X POST http://localhost:5099/api/grants/2/expenses -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d '{"budgetLineId":5,"spentOn":"'$TODAY'","amount":9000,"description":"Second van"}'

# Meet the conditions of a tranche and release it
curl -X POST http://localhost:5099/api/tranches/3/conditions/4/met -H "X-Actor: user1"
curl -X POST http://localhost:5099/api/tranches/3/conditions/5/met -H "X-Actor: user1"
curl -X POST http://localhost:5099/api/tranches/3/release -H "X-Actor: user2"

# Submit an overdue report
curl "http://localhost:5099/api/reports?status=Overdue"
curl -X POST http://localhost:5099/api/reports/6/submit -H "X-Actor: user1"

# Draft a grant and plan its reports
curl -X POST http://localhost:5099/api/grants -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"code":"GR-201","title":"Music lessons","funderId":1,"total":5000,"startsOn":"2027-01-01","endsOn":"2027-12-31","budget":[{"categoryId":1,"amount":5000}]}'
curl -X POST http://localhost:5099/api/grants/6/report-schedule -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d '{"everyMonths":6,"daysToReport":30}'
curl -X POST http://localhost:5099/api/grants/6/activate -H "X-Actor: user1"

# Overviews, and what happened to the grant
curl http://localhost:5099/api/funder-summary
curl "http://localhost:5099/api/spending?grantId=2"
curl "http://localhost:5099/api/audit?entityType=Grant&entityId=2"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/grants` | List (`search`, `funderId`, `status`, `runsOn`, `endsBy`, paging) |
| GET | `/api/grants/{id}` | One grant with its budget lines |
| GET | `/api/grants/{id}/summary` | Budget, spent, remaining and received |
| POST | `/api/grants` | Draft (`code`, `title`, `funderId`, `total`, `startsOn`, `endsOn`, `budget`, optional `variancePercent` and `thresholdPercent`) |
| PUT | `/api/grants/{id}` | Change a draft with its whole budget |
| POST | `/api/grants/{id}/activate`, `/cancel` | Start a draft or drop it |
| POST | `/api/grants/{id}/extend` | Move the end (`endsOn`) |
| POST | `/api/grants/{id}/close` | Close (optional `note`) |
| GET | `/api/expenses` | List (`search`, `grantId`, `budgetLineId`, `status`, `from`, `to`, paging) |
| GET | `/api/expenses/export` | The same list as CSV |
| GET | `/api/expenses/{id}` | One expense |
| POST | `/api/grants/{id}/expenses` | Record (`budgetLineId`, `spentOn`, `amount`, `description`, optional `reference`) |
| POST | `/api/grants/{id}/expense-batches` | Record several at once (`expenses`) |
| POST | `/api/expenses/{id}/void` | Take it back (`reason`) |
| GET | `/api/tranches` | List (`grantId`, `status`, `dueBy`, paging) |
| GET | `/api/tranches/{id}` | One tranche with its conditions |
| POST | `/api/grants/{id}/tranches` | Plan (`amount`, `dueOn`, optional `conditions`) |
| PUT | `/api/tranches/{id}` | Change the amount and date |
| POST | `/api/tranches/{id}/conditions` | Add a condition (`text`) |
| DELETE | `/api/tranches/{id}/conditions/{conditionId}` | Remove a condition |
| POST | `/api/tranches/{id}/conditions/{conditionId}/met` | Mark a condition as met |
| POST | `/api/tranches/{id}/conditions/{conditionId}/open` | Open it again |
| POST | `/api/tranches/{id}/release` | Release |
| POST | `/api/tranches/{id}/cancel` | Cancel (`reason`) |
| GET | `/api/reports` | List (`grantId`, `status`, `dueBy`, paging) |
| GET | `/api/reports/{id}` | One report |
| POST | `/api/grants/{id}/reports` | Plan (`title`, `dueOn`) |
| POST | `/api/grants/{id}/report-schedule` | Plan one per period (`everyMonths`, `daysToReport`) |
| PUT | `/api/reports/{id}` | Move the deadline (`dueOn`) |
| POST | `/api/reports/{id}/submit` | Submit |
| POST | `/api/reports/{id}/return` | Return it for changes (`reason`, `dueOn`) |
| GET | `/api/agenda` | What is due for active grants (`kind`, `days`, paging) |
| GET | `/api/funder-summary` | Totals per funder |
| GET | `/api/spending` | Expenses per month and category (`grantId`, `from`, `to`) |
| POST | `/api/daily-checks` | Run the daily check now |
| GET | `/api/funders`, `/categories` | List (`search`, `isActive`, paging) |
| GET | `/api/funders/{id}`, `/categories/{id}` | One of them |
| POST | `/api/funders`, `/categories` | Create (`code`, `name`) |
| PUT | `/api/funders/{id}`, `/categories/{id}` | Rename |
| POST | `/api/funders/{id}/activate`, `/deactivate` | Change the active flag, also for categories |
| GET | `/api/audit` | Audit entries (`entityType`, `entityId`, `action`, `actor`, `from`, `to`, paging) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies or query values.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as `over_budget_line`, `conditions_open`
  or `over_grant_total`.

## Project layout

```
src/
  domain/          Budgets, expenses, tranches, reports, summaries
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, daily job, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Domain and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).
