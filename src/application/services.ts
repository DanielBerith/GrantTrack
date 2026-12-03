import { Category, Funder } from "../domain/catalog/catalog-item.js";
import { AuditService } from "./audit/audit-service.js";
import { CatalogService } from "./catalog/catalog-service.js";
import { ExpenseService } from "./grants/expense-service.js";
import { GrantService } from "./grants/grant-service.js";
import { OverviewService } from "./grants/overview-service.js";
import { ReportService } from "./grants/report-service.js";
import { TrancheService } from "./grants/tranche-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";

export interface Services {
  funders: CatalogService<Funder>;
  categories: CatalogService<Category>;
  grants: GrantService;
  expenses: ExpenseService;
  tranches: TrancheService;
  reports: ReportService;
  overview: OverviewService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork): Services {
  return {
    funders: new CatalogService(uow, Funder, (tx) => tx.funders),
    categories: new CatalogService(uow, Category, (tx) => tx.categories),
    grants: new GrantService(uow),
    expenses: new ExpenseService(uow),
    tranches: new TrancheService(uow),
    reports: new ReportService(uow),
    overview: new OverviewService(uow),
    audit: new AuditService(uow),
  };
}
