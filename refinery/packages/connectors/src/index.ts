import type { Connector } from "@refinery/contracts";
import type postgres from "postgres";
import { fakeConnector } from "./fake/index";

export { FIELDS } from "./fake/fields";
export { fakeConnector } from "./fake/index";
export { seedFakeCrm } from "./fake/seed";

export interface ConnectionRow { id: string; provider: string; external_account_id: string }
export interface ConnectorDeps { fake: postgres.Sql; /** tests only */ fault?: "lost_response" | "down" }
/** The one place that turns a stored connection into something that can talk to a CRM. */
export function connectorFor(c: ConnectionRow, deps: ConnectorDeps): Connector {
  if (c.provider === "fake") return fakeConnector(deps.fake, c.id, c.external_account_id, deps.fault);
  throw new Error(`There is no ${c.provider} connector yet. See the connector tasks in BUILD.md.`);
}
