import { z } from "zod";
import { CatalogLimits, newItem, type CatalogItem, type CatalogState } from "../../domain/catalog/catalog-item.js";
import { ConflictError } from "../common/errors.js";
import { mapPage, type Paged } from "../common/paging.js";
import { code, object, pagingShape, parse, query, text } from "../common/validation.js";
import { found, type AppUnitOfWork, type CatalogRepository, type Repositories } from "../repositories.js";

const catalogQuery = z.object({ search: query.text(), isActive: query.boolean(), ...pagingShape });

const createRequest = object({ code: code(CatalogLimits.code), name: text(CatalogLimits.name) });

const renameRequest = object({ name: text(CatalogLimits.name) });

export type CatalogDto = Omit<CatalogState, "version">;

/** The funders or categories to choose from. */
export class CatalogService<I extends CatalogItem> {
  readonly #uow: AppUnitOfWork;
  readonly #create: new (state: CatalogState) => I;
  readonly #items: (repositories: Repositories) => CatalogRepository<I>;

  constructor(uow: AppUnitOfWork, create: new (state: CatalogState) => I, items: (repositories: Repositories) => CatalogRepository<I>) {
    this.#uow = uow;
    this.#create = create;
    this.#items = items;
  }

  list(input: unknown): Paged<CatalogDto> {
    const filter = parse(catalogQuery, input);
    return this.#uow.read((tx) => mapPage(this.#items(tx).list(filter), catalogDto));
  }

  get(id: number): CatalogDto {
    return this.#uow.read((tx) => catalogDto(found(this.#items(tx).get(id), this.#create.name, id)));
  }

  create(actor: string, input: unknown): Promise<CatalogDto> {
    const request = parse(createRequest, input);
    return this.#uow.write(actor, (tx) => {
      const item = new this.#create(newItem(request.code, request.name));
      if (this.#items(tx).codeTaken(item.code)) {
        throw new ConflictError(`${item.kind} code ${item.code} is already in use.`);
      }
      this.#items(tx).add(item);
      tx.save();
      return catalogDto(item);
    });
  }

  rename(actor: string, id: number, input: unknown): Promise<CatalogDto> {
    const { name } = parse(renameRequest, input);
    return this.#change(actor, id, (item) => item.rename(name));
  }

  setActive(actor: string, id: number, isActive: boolean): Promise<CatalogDto> {
    return this.#change(actor, id, (item) => item.setActive(isActive));
  }

  #change(actor: string, id: number, change: (item: I) => void): Promise<CatalogDto> {
    return this.#uow.write(actor, (tx) => {
      const item = found(this.#items(tx).get(id), this.#create.name, id);
      change(item);
      return catalogDto(item);
    });
  }
}

function catalogDto(item: CatalogItem): CatalogDto {
  const { code, name, isActive } = item.state;
  return { id: item.id, code, name, isActive };
}
