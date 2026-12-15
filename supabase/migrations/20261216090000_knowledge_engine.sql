-- Phase 4 — Knowledge engine (ZION-056 … ZION-068).
-- Organisation, client and project knowledge collections; versioned documents (uploads and
-- articles) with originals kept privately; chunks with full-text and pgvector embeddings written
-- only by the ingestion worker; ingestion jobs; citations on AI messages; verified project memory
-- and architectural decision records.

create extension if not exists vector with schema extensions;

-- ───────────────────────────── Types ─────────────────────────────

create type public.knowledge_scope as enum ('organisation', 'client', 'project');
create type public.knowledge_category as enum ('requirements', 'scope', 'architecture', 'api',
  'integration', 'process', 'sop', 'deployment', 'testing', 'known_issues', 'troubleshooting',
  'resolution', 'training', 'decision', 'other');
create type public.knowledge_source_kind as enum ('upload', 'article');
create type public.knowledge_status as enum ('pending', 'processing', 'ready', 'failed', 'superseded');
create type public.knowledge_job_status as enum ('queued', 'running', 'succeeded', 'failed');
create type public.memory_status as enum ('proposed', 'verified', 'rejected');
create type public.adr_status as enum ('proposed', 'accepted', 'superseded', 'deprecated', 'rejected');

-- ───────────────────────────── Collections and documents ─────────────────────────────

create table public.knowledge_collections (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  scope public.knowledge_scope not null,
  client_id uuid,
  project_id uuid,
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique nulls not distinct (organisation_id, scope, client_id, project_id, name),
  foreign key (organisation_id, client_id) references public.clients (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  check (
    (scope = 'organisation' and client_id is null and project_id is null)
    or (scope = 'client' and client_id is not null and project_id is null)
    or (scope = 'project' and project_id is not null and client_id is null)
  )
);

create table public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  collection_id uuid not null,
  title text not null check (char_length(title) between 1 and 200),
  category public.knowledge_category not null default 'other',
  source_kind public.knowledge_source_kind not null,
  -- The version that is searchable. Changes only when a newer version finishes indexing.
  current_version_id uuid,
  latest_version integer not null default 0,
  status public.knowledge_status not null default 'pending',
  chunk_count integer not null default 0,
  error_message text check (char_length(error_message) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organisation_id, id),
  unique (id, collection_id),
  foreign key (organisation_id, collection_id) references public.knowledge_collections (organisation_id, id) on delete cascade
);
create index knowledge_documents_collection_idx on public.knowledge_documents (collection_id, updated_at desc);

create table public.knowledge_document_versions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  collection_id uuid not null,
  document_id uuid not null,
  version integer not null check (version >= 1),
  source_kind public.knowledge_source_kind not null,
  file_name text not null check (char_length(file_name) between 1 and 200),
  media_type text not null check (media_type in ('application/pdf', 'text/markdown', 'text/plain',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document')),
  size_bytes integer not null check (size_bytes between 1 and 10485760),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  status public.knowledge_status not null default 'pending',
  char_count integer,
  page_count integer,
  chunk_count integer not null default 0,
  embedding_model text,
  warning text check (char_length(warning) <= 500),
  error_message text check (char_length(error_message) <= 500),
  indexed_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  unique (id, document_id),
  unique (document_id, version),
  foreign key (document_id, collection_id) references public.knowledge_documents (id, collection_id) on delete cascade
);

alter table public.knowledge_documents
  add constraint knowledge_documents_current_version_fk foreign key (current_version_id, id)
  references public.knowledge_document_versions (id, document_id) on delete set null (current_version_id);

-- Originals, kept for provenance and re-indexing. Never exposed to clients; written through
-- private.store_knowledge_file, read only by the ingestion worker.
create table private.knowledge_files (
  version_id uuid primary key references public.knowledge_document_versions (id) on delete cascade,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  content bytea not null,
  created_at timestamptz not null default now()
);
revoke all on private.knowledge_files from public, anon, authenticated;
grant select, insert, update, delete on private.knowledge_files to service_role;

create table public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  collection_id uuid not null,
  document_id uuid not null,
  version_id uuid not null,
  ordinal integer not null check (ordinal >= 0),
  heading text not null default '' check (char_length(heading) <= 500),
  page integer,
  content text not null check (char_length(content) between 1 and 12000),
  token_count integer not null check (token_count >= 0),
  content_tsv tsvector generated always as
    (to_tsvector('english'::regconfig, heading || ' ' || content)) stored,
  created_at timestamptz not null default now(),
  unique (id, collection_id),
  unique (version_id, ordinal),
  foreign key (version_id, document_id) references public.knowledge_document_versions (id, document_id) on delete cascade,
  foreign key (document_id, collection_id) references public.knowledge_documents (id, collection_id) on delete cascade
);
create index knowledge_chunks_collection_idx on public.knowledge_chunks (collection_id);
create index knowledge_chunks_document_idx on public.knowledge_chunks (document_id);
create index knowledge_chunks_tsv_idx on public.knowledge_chunks using gin (content_tsv);

-- One embedding per chunk and model. Exact (filtered) search for now; see D-037.
create table public.knowledge_embeddings (
  chunk_id uuid not null,
  collection_id uuid not null,
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  model text not null check (char_length(model) <= 100),
  embedding extensions.vector(1536) not null,
  created_at timestamptz not null default now(),
  primary key (chunk_id, model),
  foreign key (chunk_id, collection_id) references public.knowledge_chunks (id, collection_id) on delete cascade
);
create index knowledge_embeddings_collection_idx on public.knowledge_embeddings (collection_id, model);

create table public.knowledge_ingestion_jobs (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  collection_id uuid not null,
  document_id uuid not null,
  version_id uuid not null,
  reason text not null default 'upload' check (reason in ('upload', 'reindex')),
  status public.knowledge_job_status not null default 'queued',
  stage text not null default 'queued' check (stage in ('queued', 'extracting', 'chunking', 'embedding', 'storing', 'done')),
  progress integer not null default 0 check (progress between 0 and 100),
  attempts integer not null default 0,
  error_message text check (char_length(error_message) <= 500),
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz,
  foreign key (version_id, document_id) references public.knowledge_document_versions (id, document_id) on delete cascade,
  foreign key (document_id, collection_id) references public.knowledge_documents (id, collection_id) on delete cascade
);
create index knowledge_jobs_document_idx on public.knowledge_ingestion_jobs (document_id, created_at desc);

-- ───────────────────────────── AI integration ─────────────────────────────

alter table public.ai_conversations add column knowledge_enabled boolean not null default true;

-- Knowledge retrieved for a user message. Text is not copied: it is read from the index when the
-- conversation is replayed, so deleted or revoked sources stop reaching the model.
create table public.ai_message_sources (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  conversation_id uuid not null references public.ai_conversations (id) on delete cascade,
  message_id uuid not null references public.ai_messages (id) on delete cascade,
  ordinal smallint not null check (ordinal between 1 and 50),
  chunk_id uuid references public.knowledge_chunks (id) on delete set null,
  document_id uuid references public.knowledge_documents (id) on delete set null,
  version_number integer,
  score real,
  created_at timestamptz not null default now(),
  unique (message_id, ordinal)
);
create index ai_message_sources_conversation_idx on public.ai_message_sources (conversation_id);

-- Embedding usage (ingestion of organisation or client collections) has no project.
alter table public.ai_usage alter column project_id drop not null;
alter table public.ai_usage add column purpose text not null default 'chat'
  check (purpose in ('chat', 'embedding'));

-- ───────────────────────────── Memory and decisions ─────────────────────────────

create table public.project_memories (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  project_id uuid not null,
  environment_id uuid,
  statement text not null check (char_length(statement) between 1 and 1000),
  details text not null default '' check (char_length(details) <= 4000),
  source_kind text not null default 'manual' check (source_kind in ('manual', 'conversation')),
  source_conversation_id uuid references public.ai_conversations (id) on delete set null,
  source_message_id uuid references public.ai_messages (id) on delete set null,
  status public.memory_status not null default 'proposed',
  version integer not null default 1,
  proposed_by uuid references auth.users (id) on delete set null,
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  review_note text not null default '' check (char_length(review_note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade,
  foreign key (organisation_id, project_id, environment_id)
    references public.project_environments (organisation_id, project_id, id) on delete cascade
);
create index project_memories_project_idx on public.project_memories (project_id, status);

create table public.architectural_decisions (
  id uuid primary key default gen_random_uuid(),
  organisation_id uuid not null references public.organisations (id) on delete cascade,
  project_id uuid not null,
  number integer not null,
  title text not null check (char_length(title) between 1 and 200),
  status public.adr_status not null default 'proposed',
  context text not null default '' check (char_length(context) <= 20000),
  decision text not null default '' check (char_length(decision) <= 20000),
  consequences text not null default '' check (char_length(consequences) <= 20000),
  superseded_by_id uuid references public.architectural_decisions (id) on delete set null,
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, number),
  foreign key (organisation_id, project_id) references public.projects (organisation_id, id) on delete cascade
);

-- ───────────────────────────── Access helpers ─────────────────────────────

-- Project managers: owners/admins, managers with access, developers assigned to the project.
create function private.can_manage_project(project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.projects p
    where p.id = project and private.can_access_project(p.id)
      and (private.has_org_role(p.organisation_id, '{owner,admin,manager}')
        or (private.has_org_role(p.organisation_id, '{developer}')
          and exists (select 1 from public.project_members pm where pm.project_id = p.id and pm.user_id = auth.uid())))
  )
$$;

-- Readers: organisation collections → every member; client collections → people who can reach the
-- client or any of its projects; project collections → people who can reach the project.
create function private.collection_row_visible(org uuid, sc public.knowledge_scope, client uuid, project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_org_member(org) and case sc
    when 'organisation' then true
    when 'client' then private.can_access_client(client)
      or exists (select 1 from public.projects p where p.client_id = client and private.can_access_project(p.id))
    when 'project' then private.can_access_project(project)
  end
$$;

-- Writers: organisation collections → owners/admins; client → also managers with access;
-- project → project managers.
create function private.can_manage_collection(org uuid, sc public.knowledge_scope, client uuid, project uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_org_admin(org) or case sc
    when 'organisation' then false
    when 'client' then private.has_org_role(org, '{manager}') and private.can_access_client(client)
    when 'project' then private.can_manage_project(project)
  end
$$;

create function private.manages_collection(collection uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select private.can_manage_collection(c.organisation_id, c.scope, c.client_id, c.project_id)
    from public.knowledge_collections c where c.id = collection), false)
$$;

-- Every collection the caller may read, computed once per statement in policies
-- (`= any ((select private.visible_collection_ids())::uuid[])`), so chunk scans do not re-check per row.
create function private.visible_collection_ids()
returns uuid[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(c.id), '{}')
  from public.knowledge_collections c
  join public.organisation_members m
    on m.organisation_id = c.organisation_id and m.user_id = auth.uid() and m.status = 'active'
  where private.collection_row_visible(c.organisation_id, c.scope, c.client_id, c.project_id)
$$;

-- Stores an uploaded original for a version the caller may write. Bytes never leave the database
-- except to the ingestion worker.
create function private.store_knowledge_file(p_version uuid, p_content bytea)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v record;
begin
  select dv.id, dv.organisation_id, dv.collection_id, dv.size_bytes into v
  from public.knowledge_document_versions dv where dv.id = p_version;
  if v.id is null or not private.manages_collection(v.collection_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if octet_length(p_content) <> v.size_bytes then
    raise exception 'size mismatch' using errcode = '22023';
  end if;
  insert into private.knowledge_files (version_id, organisation_id, content)
  values (v.id, v.organisation_id, p_content);
end;
$$;

-- Text of an article or Markdown/text upload, for editing a new version. Binary originals are
-- never returned.
create function private.knowledge_file_text(p_version uuid)
returns text language sql stable security definer set search_path = '' as $$
  select convert_from(f.content, 'UTF8')
  from private.knowledge_files f
  join public.knowledge_document_versions v on v.id = f.version_id
  join public.knowledge_collections c on c.id = v.collection_id
  where f.version_id = p_version and v.media_type in ('text/markdown', 'text/plain')
    and private.collection_row_visible(c.organisation_id, c.scope, c.client_id, c.project_id)
$$;

-- Version numbers are assigned here (callers cannot pick them), and the document records its
-- latest version so the worker knows which result to report.
create function private.on_knowledge_version_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  d record;
begin
  select k.id, k.latest_version, k.source_kind, k.collection_id, k.organisation_id into d
  from public.knowledge_documents k where k.id = new.document_id for update;
  if d.id is null or d.collection_id <> new.collection_id or d.organisation_id <> new.organisation_id then
    raise exception 'document not found' using errcode = '42501';
  end if;
  if new.source_kind <> d.source_kind then
    raise exception 'a new version must keep the document''s source kind' using errcode = '23514';
  end if;
  new.version := d.latest_version + 1;
  new.status := 'pending';
  update public.knowledge_documents set latest_version = new.version, status = 'pending',
    error_message = null where id = d.id;
  return new;
end;
$$;
create trigger assign_version before insert on public.knowledge_document_versions
  for each row execute function private.on_knowledge_version_insert();

grant execute on function private.knowledge_file_text(uuid) to authenticated, service_role;
grant execute on function private.can_manage_project(uuid),
  private.collection_row_visible(uuid, public.knowledge_scope, uuid, uuid),
  private.can_manage_collection(uuid, public.knowledge_scope, uuid, uuid),
  private.manages_collection(uuid), private.visible_collection_ids(),
  private.store_knowledge_file(uuid, bytea) to authenticated, service_role;

-- ───────────────────────────── Guards ─────────────────────────────

create function private.guard_knowledge_collection()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.organisation_id, new.scope, new.client_id, new.project_id)
     is distinct from (old.organisation_id, old.scope, old.client_id, old.project_id) then
    raise exception 'collection scope cannot change' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger guard before update on public.knowledge_collections
  for each row execute function private.guard_knowledge_collection();

-- Editing a memory's content sends it back for verification; reviews record who and when.
create function private.guard_project_memory()
returns trigger language plpgsql set search_path = '' as $$
begin
  if (new.organisation_id, new.project_id, new.proposed_by, new.source_kind)
     is distinct from (old.organisation_id, old.project_id, old.proposed_by, old.source_kind) then
    raise exception 'memory scope and source cannot change' using errcode = '42501';
  end if;
  if (new.statement, new.details, new.environment_id) is distinct from (old.statement, old.details, old.environment_id) then
    new.version := old.version + 1;
    new.status := 'proposed';
    new.reviewed_by := null;
    new.reviewed_at := null;
  elsif new.status is distinct from old.status then
    new.reviewed_by := auth.uid();
    new.reviewed_at := now();
  end if;
  return new;
end;
$$;
create trigger guard before update on public.project_memories
  for each row execute function private.guard_project_memory();

-- Decision numbers are per project; accepting records who decided.
create function private.guard_architectural_decision()
returns trigger language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform pg_advisory_xact_lock(hashtext('adr:' || new.project_id::text));
    select coalesce(max(d.number), 0) + 1 into new.number
    from public.architectural_decisions d where d.project_id = new.project_id;
  elsif (new.organisation_id, new.project_id, new.number) is distinct from (old.organisation_id, old.project_id, old.number) then
    raise exception 'decision identity cannot change' using errcode = '42501';
  end if;
  if new.superseded_by_id is not null and not exists (
    select 1 from public.architectural_decisions s
    where s.id = new.superseded_by_id and s.project_id = new.project_id and s.id <> new.id
  ) then
    raise exception 'a decision can only be superseded by another decision in the same project' using errcode = '23514';
  end if;
  if new.status = 'accepted' and (tg_op = 'INSERT' or old.status <> 'accepted') then
    new.decided_by := auth.uid();
    new.decided_at := now();
  end if;
  return new;
end;
$$;
create trigger guard before insert or update on public.architectural_decisions
  for each row execute function private.guard_architectural_decision();

create trigger set_updated_at before update on public.knowledge_collections
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.knowledge_documents
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.project_memories
  for each row execute function private.set_updated_at();
create trigger set_updated_at before update on public.architectural_decisions
  for each row execute function private.set_updated_at();

-- Audit: who created, renamed or removed knowledge, and every memory/decision change.
create trigger audit after insert or update or delete on public.knowledge_collections
  for each row execute function private.audit_change();
create trigger audit after insert or delete on public.knowledge_documents
  for each row execute function private.audit_change();
create trigger audit_update after update on public.knowledge_documents
  for each row when ((old.title, old.category) is distinct from (new.title, new.category))
  execute function private.audit_change();
create trigger audit after insert on public.knowledge_document_versions
  for each row execute function private.audit_change();
create trigger audit after insert or update or delete on public.project_memories
  for each row execute function private.audit_change();
create trigger audit after insert or update or delete on public.architectural_decisions
  for each row execute function private.audit_change();

-- ───────────────────────────── Privileges and RLS ─────────────────────────────
-- Clients may create documents, versions and jobs, but only the worker (privileged) writes
-- indexing state, chunks and embeddings.

grant select, insert, update, delete on public.knowledge_collections, public.project_memories,
  public.architectural_decisions to authenticated, service_role;
grant select, delete on public.knowledge_documents to authenticated;
grant insert (organisation_id, collection_id, title, category, source_kind, created_by)
  on public.knowledge_documents to authenticated;
grant update (title, category) on public.knowledge_documents to authenticated;
grant select on public.knowledge_document_versions to authenticated;
grant insert (organisation_id, collection_id, document_id, version, source_kind, file_name, media_type,
  size_bytes, sha256, created_by) on public.knowledge_document_versions to authenticated;
grant select on public.knowledge_chunks, public.knowledge_embeddings to authenticated;
grant select on public.knowledge_ingestion_jobs to authenticated;
grant insert (organisation_id, collection_id, document_id, version_id, reason, created_by)
  on public.knowledge_ingestion_jobs to authenticated;
grant select, insert on public.ai_message_sources to authenticated;
grant all on public.knowledge_documents, public.knowledge_document_versions, public.knowledge_chunks,
  public.knowledge_embeddings, public.knowledge_ingestion_jobs, public.ai_message_sources to service_role;

alter table public.knowledge_collections enable row level security;
alter table public.knowledge_documents enable row level security;
alter table public.knowledge_document_versions enable row level security;
alter table public.knowledge_chunks enable row level security;
alter table public.knowledge_embeddings enable row level security;
alter table public.knowledge_ingestion_jobs enable row level security;
alter table public.ai_message_sources enable row level security;
alter table public.project_memories enable row level security;
alter table public.architectural_decisions enable row level security;

create policy knowledge_collections_select on public.knowledge_collections for select to authenticated
  using (private.collection_row_visible(organisation_id, scope, client_id, project_id));
create policy knowledge_collections_insert on public.knowledge_collections for insert to authenticated
  with check (created_by = auth.uid() and private.can_manage_collection(organisation_id, scope, client_id, project_id));
create policy knowledge_collections_update on public.knowledge_collections for update to authenticated
  using (private.can_manage_collection(organisation_id, scope, client_id, project_id))
  with check (private.can_manage_collection(organisation_id, scope, client_id, project_id));
create policy knowledge_collections_delete on public.knowledge_collections for delete to authenticated
  using (private.can_manage_collection(organisation_id, scope, client_id, project_id));

create policy knowledge_documents_select on public.knowledge_documents for select to authenticated
  using (collection_id = any ((select private.visible_collection_ids())::uuid[]));
create policy knowledge_documents_insert on public.knowledge_documents for insert to authenticated
  with check (created_by = auth.uid() and private.manages_collection(collection_id));
create policy knowledge_documents_update on public.knowledge_documents for update to authenticated
  using (private.manages_collection(collection_id)) with check (private.manages_collection(collection_id));
create policy knowledge_documents_delete on public.knowledge_documents for delete to authenticated
  using (private.manages_collection(collection_id));

create policy knowledge_versions_select on public.knowledge_document_versions for select to authenticated
  using (collection_id = any ((select private.visible_collection_ids())::uuid[]));
create policy knowledge_versions_insert on public.knowledge_document_versions for insert to authenticated
  with check (created_by = auth.uid() and private.manages_collection(collection_id));

create policy knowledge_chunks_select on public.knowledge_chunks for select to authenticated
  using (collection_id = any ((select private.visible_collection_ids())::uuid[]));
create policy knowledge_embeddings_select on public.knowledge_embeddings for select to authenticated
  using (collection_id = any ((select private.visible_collection_ids())::uuid[]));

create policy knowledge_jobs_select on public.knowledge_ingestion_jobs for select to authenticated
  using (collection_id = any ((select private.visible_collection_ids())::uuid[]));
create policy knowledge_jobs_insert on public.knowledge_ingestion_jobs for insert to authenticated
  with check (created_by = auth.uid() and private.manages_collection(collection_id));

create policy ai_message_sources_select on public.ai_message_sources for select to authenticated
  using (private.conversation_visible(conversation_id));
create policy ai_message_sources_insert on public.ai_message_sources for insert to authenticated
  with check (private.owns_conversation(conversation_id));

create policy project_memories_select on public.project_memories for select to authenticated
  using (private.can_access_project(project_id)
    and (environment_id is null or private.can_access_environment(environment_id)));
create policy project_memories_insert on public.project_memories for insert to authenticated
  with check (proposed_by = auth.uid() and status = 'proposed' and private.can_use_ai(organisation_id)
    and private.can_access_project(project_id)
    and (environment_id is null or private.can_access_environment(environment_id)));
create policy project_memories_update on public.project_memories for update to authenticated
  using (private.can_manage_project(project_id) or (proposed_by = auth.uid() and status = 'proposed'))
  with check (private.can_manage_project(project_id) or (proposed_by = auth.uid() and status = 'proposed'));
create policy project_memories_delete on public.project_memories for delete to authenticated
  using (private.can_manage_project(project_id) or (proposed_by = auth.uid() and status = 'proposed'));

create policy architectural_decisions_select on public.architectural_decisions for select to authenticated
  using (private.can_access_project(project_id));
create policy architectural_decisions_write on public.architectural_decisions for all to authenticated
  using (private.can_manage_project(project_id)) with check (private.can_manage_project(project_id));
