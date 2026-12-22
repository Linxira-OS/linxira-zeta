/**
 * Polling source for `team.graph.get` used by Team Home and Team graph.
 *
 * The Host answers an unchanged poll with an empty stub. Keeping the version
 * token here lets `invalidate()` force a full read immediately after a worker
 * spawn/configure, so new worker membership and model/thinking facts replace
 * the roster on the very next query instead of waiting for unrelated activity.
 */
import type { PagesClient, TeamGraphReadModel } from "@linxiraos/pages-contract";

export class TeamHomeGraphSource {
  readonly #client: Pick<PagesClient, "query">;
  #version: string | undefined;

  constructor(client: Pick<PagesClient, "query">) {
    this.#client = client;
  }

  get version(): string | undefined {
    return this.#version;
  }

  /** Drop the cached version so the next load reads the full graph. */
  invalidate(): void {
    this.#version = undefined;
  }

  async load(): Promise<TeamGraphReadModel> {
    const sinceVersion = this.#version;
    const result = await this.#client.query(
      "team.graph.get",
      sinceVersion === undefined ? {} : { sinceVersion },
    );
    this.#version = result.version;
    return result;
  }
}
