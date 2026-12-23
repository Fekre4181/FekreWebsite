import type { CrmRecord, ObjectType, Page, RecordRef } from "@refinery/contracts";
import type { Sql } from "../client";

type Row = { id: string; connection_id: string; object_type: string; external_id: string; props: CrmRecord["props"]; source_updated_at: Date | null };
const toRecord = (r: Row): CrmRecord => ({ id: r.id, connectionId: r.connection_id, objectType: r.object_type, externalId: r.external_id, props: r.props, sourceUpdatedAt: r.source_updated_at?.toISOString() ?? null });
const cols = (sql: Sql) => sql`r.id, r.connection_id, r.object_type, r.external_id, r.props, r.source_updated_at`;

/** Mirrors one page. Links replace what the record pointed to before; deleted records leave their keys and findings behind. */
export async function savePage(sql: Sql, orgId: string, connectionId: string, page: Page, keysOf: (r: Pick<CrmRecord, "objectType" | "props">) => { kind: string; value: string }[]) {
  if (page.records.length) {
    const rows = await sql<{ id: string; object_type: string; external_id: string }[]>`
      insert into app.crm_records (org_id, connection_id, object_type, external_id, props, source_updated_at)
      select ${orgId}, ${connectionId}, x.t, x.i, x.p, x.u from jsonb_to_recordset(${sql.json(page.records.map((r) => ({ t: r.objectType, i: r.externalId, p: r.props, u: r.sourceUpdatedAt })) as never)})
        as x(t text, i text, p jsonb, u timestamptz)
      on conflict (org_id, connection_id, object_type, external_id) do update
        set props = excluded.props, source_updated_at = excluded.source_updated_at, synced_at = now(), deleted_at = null
      returning id, object_type, external_id`;
    const id = new Map(rows.map((r) => [`${r.object_type}:${r.external_id}`, r.id])), ids = [...id.values()];
    const keys = page.records.flatMap((r) => keysOf(r).map((k) => ({ r: id.get(`${r.objectType}:${r.externalId}`)!, k: k.kind, v: k.value })));
    await sql`delete from app.record_keys where record_id = any(${ids})`;
    if (keys.length) await sql`insert into app.record_keys (org_id, record_id, key_kind, key_value)
      select ${orgId}, x.r, x.k, x.v from jsonb_to_recordset(${sql.json(keys)}) as x(r uuid, k text, v text) on conflict do nothing`;
    await sql`delete from app.crm_links where from_record = any(${ids})`;
    if (page.links.length) await sql`insert into app.crm_links (org_id, from_record, to_record, kind)
      select ${orgId}, x.f, t.id, x.k from jsonb_to_recordset(${sql.json(page.links.map((l) => ({ f: id.get(`${l.from.objectType}:${l.from.externalId}`), t: l.to.objectType, i: l.to.externalId, k: l.kind })) as never)})
        as x(f uuid, t text, i text, k text)
      join app.crm_records t on t.connection_id = ${connectionId} and t.object_type = x.t and t.external_id = x.i on conflict do nothing`;
  }
  if (page.deleted.length) await markDeleted(sql, page.deleted);
}

async function markDeleted(sql: Sql, refs: RecordRef[]) {
  const gone = (await sql<{ id: string }[]>`update app.crm_records r set deleted_at = coalesce(deleted_at, now())
    from jsonb_to_recordset(${sql.json(refs as never)}) as x("connectionId" uuid, "objectType" text, "externalId" text)
    where r.connection_id = x."connectionId" and r.object_type = x."objectType" and r.external_id = x."externalId" returning r.id`).map((r) => r.id);
  if (!gone.length) return;
  await sql`delete from app.record_keys where record_id = any(${gone})`;
  await sql`delete from app.crm_links where from_record = any(${gone}) or to_record = any(${gone})`;
  await closeFindings(sql, sql`f.record_ids[1] = any(${gone})`);
}

/** Closes findings that no longer hold, and withdraws the undecided proposals that came from them. */
export async function closeFindings(sql: Sql, which: ReturnType<Sql>) {
  await sql`with closed as (update app.findings f set status = 'resolved', last_seen_at = now() where f.status in ('open', 'proposed') and ${which} returning f.id)
    update app.proposals set status = 'superseded', status_reason = 'the problem is gone' where status = 'pending' and finding_id in (select id from closed)`;
}

export async function countRecords(sql: Sql, types: ObjectType[]) {
  return (await sql<{ n: number }[]>`select count(*) as n from app.crm_records where object_type = any(${types}) and deleted_at is null`)[0]!.n;
}
/** Splits by a hash of the id, so that shards don't move when records are added. */
export async function loadShard(sql: Sql, types: ObjectType[], shard: number, of: number): Promise<CrmRecord[]> {
  return (await sql<Row[]>`select ${cols(sql)} from app.crm_records r where r.object_type = any(${types}) and r.deleted_at is null
    and mod(hashtext(r.id::text)::bigint + 2147483648, ${of}) = ${shard} order by r.id`).map(toRecord);
}

/** What the pure rules may ask about: records that share a key, and records linked to either. */
export async function loadNeighbours(sql: Sql, records: CrmRecord[]) {
  const own = records.map((r) => r.id), keys = new Map<string, CrmRecord[]>(), links = new Map<string, CrmRecord[]>();
  const push = (m: Map<string, CrmRecord[]>, k: string, r: CrmRecord) => { const l = m.get(k); if (l) l.push(r); else m.set(k, [r]); };
  // Contacts that share only a domain are colleagues, not candidates, and there can be thousands.
  const peers = await sql<(Row & { key: string })[]>`select distinct k.key_kind || ':' || k.key_value as key, ${cols(sql)}
    from app.record_keys mine join app.record_keys k using (org_id, key_kind, key_value) join app.crm_records r on r.id = k.record_id
    where mine.record_id = any(${own}) and r.deleted_at is null and (k.key_kind = 'email' or r.object_type = 'company') order by 1, r.id`;
  for (const p of peers) push(keys, p.key, toRecord(p));
  const ids = [...new Set([...own, ...peers.map((p) => p.id)])];
  const linked = await sql<(Row & { near: string })[]>`
    select l.from_record as near, ${cols(sql)} from app.crm_links l join app.crm_records r on r.id = l.to_record where l.from_record = any(${ids}) and r.deleted_at is null
    union all select l.to_record, ${cols(sql)} from app.crm_links l join app.crm_records r on r.id = l.from_record where l.to_record = any(${ids}) and r.deleted_at is null`;
  for (const l of linked) push(links, l.near, toRecord(l));
  return { keys, links };
}
