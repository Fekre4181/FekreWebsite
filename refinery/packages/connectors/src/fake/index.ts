import type { Capabilities, Connector, Page, Props, RecordRef, WriteResult } from "@refinery/contracts";
import postgres from "postgres";
import { FIELDS } from "./fields";

type Row = { external_id: string; props: Props; updated_at: string; deleted: boolean };
const PAGE = 100;
// Like HubSpot: a merge or a delete cannot be undone, and there is no conditional write.
const capabilities: Capabilities = {
  reversibility: { update_fields: "full", associate: "full", reassign_owner: "full", merge: "none", delete: "none" },
  conditionalWrite: false, batchSize: 100,
};

/** fault: "lost_response" writes and then reports a timeout, as a real network can. Tests use it. */
export function fakeConnector(sql: postgres.Sql, connectionId: string, account: string, fault?: "lost_response" | "down"): Connector {
  const ref = (objectType: string, externalId: string): RecordRef => ({ connectionId, objectType, externalId });
  // Postgres keeps microseconds and Date does not, so timestamps stay text.
  const at = sql`to_char(updated_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as updated_at`;
  return {
    provider: "fake", capabilities,
    async fields(type) { return FIELDS[type] ?? []; },

    async pull(type, cursor, signal): Promise<Page> {
      signal.throwIfAborted();
      const from = (cursor as { at: string; id: string } | null) ?? { at: "1970-01-01T00:00:00Z", id: "" };
      const rows = await sql<Row[]>`select external_id, props, deleted, ${at} from fake_crm.records
        where account = ${account} and object_type = ${type} and (records.updated_at, external_id) > (${from.at}::text::timestamptz, ${from.id})
        order by records.updated_at, external_id limit ${PAGE}`;
      const ids = rows.map((r) => r.external_id);
      const links = ids.length ? await sql<{ from_id: string; to_type: string; to_id: string }[]>`select from_id, to_type, to_id from fake_crm.links
        where account = ${account} and from_type = ${type} and from_id = any(${ids})` : [];
      const last = rows.at(-1);
      return {
        records: rows.filter((r) => !r.deleted).map((r) => ({ ...ref(type, r.external_id), props: r.props, sourceUpdatedAt: r.updated_at })),
        links: links.map((l) => ({ from: ref(type, l.from_id), to: ref(l.to_type, l.to_id), kind: l.to_type })),
        deleted: rows.filter((r) => r.deleted).map((r) => ref(type, r.external_id)),
        cursor: last ? { at: last.updated_at, id: last.external_id } : cursor, done: rows.length < PAGE,
      };
    },

    async read(refs) {
      return Promise.all(refs.map(async (r) => {
        const [row] = await sql<Row[]>`select external_id, props, deleted, ${at} from fake_crm.records
          where account = ${account} and object_type = ${r.objectType} and external_id = ${r.externalId}`;
        return row && !row.deleted ? { ...r, props: row.props, sourceUpdatedAt: row.updated_at } : null;
      }));
    },

    async linked(from, toType) {
      return (await sql<{ to_id: string }[]>`select to_id from fake_crm.links where account = ${account}
        and from_type = ${from.objectType} and from_id = ${from.externalId} and to_type = ${toType}`).map((r) => r.to_id);
    },

    async write({ op, ref: r, target, after, idempotencyKey }): Promise<WriteResult> {
      if (fault === "down") return { status: "failed", retryable: true, message: "The simulated CRM is not answering." };
      const result = await sql.begin(async (tx): Promise<WriteResult> => {
        const [seen] = await tx`select response from fake_crm.writes where account = ${account} and idempotency_key = ${idempotencyKey}`;
        if (seen) return { status: "succeeded", response: seen.response };
        const [live] = await tx`select 1 from fake_crm.records where account = ${account} and object_type = ${r.objectType}
          and external_id = ${r.externalId} and not deleted for update`;
        if (!live) return { status: "failed", retryable: false, message: "The record no longer exists." };
        const set = async (type: string, id: string) => tx`update fake_crm.records set props = props || ${tx.json(after)}, updated_at = clock_timestamp(), updated_by = 'refinery'
          where account = ${account} and object_type = ${type} and external_id = ${id}`;
        if (op === "update_fields" || op === "reassign_owner") await set(r.objectType, r.externalId);
        else if (op === "associate") {
          const { type, id } = target as { type: string; id: string | null };
          await tx`delete from fake_crm.links where account = ${account} and from_type = ${r.objectType} and from_id = ${r.externalId} and to_type = ${type}`;
          if (after[type] != null) await tx`insert into fake_crm.links values (${account}, ${r.objectType}, ${r.externalId}, ${type}, ${id ?? String(after[type])})`;
          await tx`update fake_crm.records set updated_at = clock_timestamp(), updated_by = 'refinery' where account = ${account} and object_type = ${r.objectType} and external_id = ${r.externalId}`;
        } else if (op === "merge") {
          const losers = (target as { merge_ids: string[] }).merge_ids;
          for (const side of ["from", "to"] as const) {
            const [type, id] = [tx(`${side}_type`), tx(`${side}_id`)];
            const cols = side === "from" ? tx`${account}, ${r.objectType}, ${r.externalId}, to_type, to_id` : tx`${account}, from_type, from_id, ${r.objectType}, ${r.externalId}`;
            await tx`insert into fake_crm.links select ${cols} from fake_crm.links where account = ${account} and ${type} = ${r.objectType} and ${id} = any(${losers}) on conflict do nothing`;
            await tx`delete from fake_crm.links where account = ${account} and ${type} = ${r.objectType} and ${id} = any(${losers})`;
          }
          await tx`update fake_crm.records set deleted = true, updated_at = clock_timestamp(), updated_by = 'refinery' where account = ${account} and object_type = ${r.objectType} and external_id = any(${losers})`;
          // Records that pointed at a loser must sync again.
          await tx`update fake_crm.records x set updated_at = clock_timestamp() from fake_crm.links l where l.account = ${account} and x.account = l.account
            and l.to_type = ${r.objectType} and l.to_id = ${r.externalId} and x.object_type = l.from_type and x.external_id = l.from_id`;
          await set(r.objectType, r.externalId);
        } else return { status: "failed", retryable: false, message: "Refinery does not delete records." };
        const response = { id: r.externalId, op };
        await tx`insert into fake_crm.writes (account, idempotency_key, response) values (${account}, ${idempotencyKey}, ${tx.json(response)})`;
        return { status: "succeeded", response };
      }) as WriteResult;
      return fault === "lost_response" && result.status === "succeeded" ? { status: "unknown", message: "The connection dropped before the CRM answered." } : result;
    },
  };
}
