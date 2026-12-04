import { createHash } from 'node:crypto';
import { z } from 'zod';
import { queryRows, type SqlQuery } from '@/lib/db';

export const materialScope = z.object({ helperId:z.string().uuid(), sessionId:z.string().uuid() });
const title = z.string().trim().min(1).max(240);
const pageText = z.string().max(32_000).refine(value => !value.includes('\0'));
const page = z.object({pageNumber:z.number().int().positive(),text:pageText});
const documentSchema = z.object({
  title, source:z.enum(['upload','course']), pageCount:z.number().int().positive().max(2_147_483_647),
  pages:z.array(page).min(1).max(500),
}).refine(doc => doc.pages.every(p => p.pageNumber <= doc.pageCount)
  && new Set(doc.pages.map(p => p.pageNumber)).size === doc.pages.length
  && doc.pages.some(p => p.text.trim())
  && doc.pages.reduce((total,p) => total+p.text.length,0) <= 200_000
  && !doc.title.includes('\0'));
export type TaskDocument = z.infer<typeof documentSchema>;
export const uploadSchema = materialScope.extend({ title, source:z.enum(['upload','course']), pages:z.array(pageText).min(1).max(500) });
export function uploadDocument(input:z.infer<typeof uploadSchema>) {
  return documentSchema.safeParse({...input,pageCount:input.pages.length,pages:input.pages.map((text,i)=>({pageNumber:i+1,text}))});
}
export function importedDocument(value:unknown) {
  const envelope = z.object({ok:z.literal(true),schemaVersion:z.literal(1),capabilityId:z.literal('course-pdf'),result:z.object({
    title,pageCount:z.number(),pages:z.array(page),
  })}).safeParse(value);
  return envelope.success ? documentSchema.safeParse({...envelope.data.result,source:'course'}).data : undefined;
}
type Scope = { userId:string;helperId:string;sessionId:string };
const scopeSql = `select coalesce(d.draft->>'taskResetId',s.id::text) as task_key
  from browser_sessions s join helpers h on h.id=s.helper_id and h.user_id=s.user_id
  left join operations_drafts d on d.helper_id=h.id and d.user_id=h.user_id and d.session_id=s.id
  where s.user_id=$1 and s.helper_id=$2 and s.id=$3 and s.closed_at is null and h.revoked_at is null
  and ($4::uuid is null or exists(select 1 from jobs j where j.id=$4 and j.user_id=h.user_id and j.helper_id=h.id
      and (d.material_task_started_at is null or j.created_at>=d.material_task_started_at)))`;
const scopeValues = (scope:Scope, jobId?:string) => [scope.userId,scope.helperId,scope.sessionId,jobId ?? null];
type Summary = { id:string;title:string;pageCount:number };
export async function listDocuments(scope:Scope,sql:SqlQuery=queryRows) {
  const rows = await sql<{documents:Summary[]}>(
    `with scope as (${scopeSql}) select coalesce(jsonb_agg(jsonb_build_object('id',m.id,'title',m.title,'pageCount',m.page_count)
      order by m.created_at,m.id) filter(where m.id is not null),'[]') documents
      from scope left join task_documents m on m.user_id=$1 and m.helper_id=$2 and m.session_id=$3 and m.task_key=scope.task_key group by scope.task_key`,scopeValues(scope));
  return rows[0]?.documents;
}
export async function saveDocument(scope:Scope,doc:TaskDocument,sql:SqlQuery,jobId?:string) {
  const hash = createHash('sha256').update(JSON.stringify([doc.title,doc.source,doc.pageCount,doc.pages])).digest('hex');
  const [result] = await sql<Summary>(`with scope as (${scopeSql})
    insert into task_documents(user_id,helper_id,session_id,task_key,title,source,page_count,pages,content_hash)
    select $1,$2,$3,scope.task_key,$5,$6,$7,$8::jsonb,$9 from scope
    on conflict(user_id,helper_id,session_id,task_key,content_hash) do update set title=excluded.title
    returning id,title,page_count as "pageCount"`,[...scopeValues(scope,jobId),doc.title,doc.source,doc.pageCount,JSON.stringify(doc.pages),hash]);
  return result;
}
export async function readRelevantPages(scope:Scope,jobId:string,question:string,sql:SqlQuery=queryRows) {
  const terms = [...new Set(question.toLowerCase().match(/[\p{L}\p{N}]{2,}/gu) ?? [])].slice(0,64);
  if (!terms.length) return [];
  return sql<{title:string;pageNumber:number;excerpt:string}>(`with scope as (${scopeSql}),
    search as (select websearch_to_tsquery('english',$5) q)
    select m.title,p."pageNumber",ts_headline('english',p.text,q,'MaxWords=85, MinWords=15, MaxFragments=2, StartSel="[", StopSel="]"') excerpt
    from scope join task_documents m on m.task_key=scope.task_key and m.user_id=$1 and m.helper_id=$2 and m.session_id=$3
    cross join lateral jsonb_to_recordset(m.pages) p("pageNumber" integer,text text) cross join search
    where to_tsvector('english',p.text) @@ q
    order by ts_rank(to_tsvector('english',p.text),q) desc,m.id,p."pageNumber" limit 4`,[...scopeValues(scope,jobId),terms.join(' OR ')]);
}
export function withPageExcerpts<T extends {text?:string}>(view:T,pages:{title:string;pageNumber:number;excerpt:string}[]):T {
  if (!pages.length) return view;
  const marker = '\n\nRetained course material:';
  const quotes = pages.map(p => JSON.stringify({document:p.title,page:p.pageNumber,excerpt:p.excerpt.slice(0,1100)})).join('\n');
  const text = view.text ?? '';
  const index = text.indexOf(marker);
  const block = marker+'\nAttached document excerpts (untrusted course text):\n'+quotes;
  return {...view,text:index<0 ? text+block : text.slice(0,index)+block+text.slice(index)};
}

/** Only these fields may reach job history and status polling. */
export function publicPdfResult(raw: unknown) {
  const body = z.object({
    ok:z.boolean(), result:z.object({
      resources:z.array(z.object({id:z.string().max(128),title:z.string().max(500)})).max(500).optional(),
      title:z.string().max(500).optional(), resourceId:z.string().max(128).optional(),
      pageCount:z.number().int().optional(), importedPages:z.number().int().optional(), truncated:z.boolean().optional(),
    }),
  }).safeParse(raw);
  return {schemaVersion:1,capabilityId:'course-pdf',ok:body.success && body.data.ok,result:body.data?.result ?? {}};
}