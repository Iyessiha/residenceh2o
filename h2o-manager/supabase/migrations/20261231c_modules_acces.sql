-- ============================================================
-- Accès par module pour chaque utilisateur + correctif de sécurité sur profiles
--   • CORRECTIF : un utilisateur connecté pouvait modifier son propre rôle (politique « profiles_own » trop large).
--     Désormais profiles est en lecture seule pour tout le monde ; seules les fonctions admin la modifient.
--   • profiles.modules : liste des modules autorisés pour un utilisateur (NULL = accès par défaut de son rôle)
--   • Trésorerie, Personnel et Paie sont protégés dans la base elle-même par ces modules
-- Prérequis : 20261230_audit_journal.sql et 20261231b_utilisateurs_acces.sql. Idempotente.
-- ============================================================

-- ── 1. Correctif : profiles en lecture seule ───────────────
drop policy if exists "profiles_own" on profiles;
drop policy if exists profiles_lecture_propre on profiles;
create policy profiles_lecture_propre on profiles for select to authenticated using (auth.uid() = id);
revoke insert, update, delete, truncate on profiles from anon, authenticated;

-- ── 2. Modules ─────────────────────────────────────────────
alter table profiles add column if not exists modules text[];

create or replace function h2o_tous_modules()
returns text[] language sql immutable as $fn$
  select array['reservations','calendrier','duplexes','chambres','clients','entreprises','demarcheurs','restaurant','qr-commande',
               'boutique','stock','evenements','assistance','facturation','tresorerie','rapports','personnel','paie','equipe','photos','parametres']
$fn$;

create or replace function h2o_modules_defaut(p_role text)
returns text[] language sql immutable as $fn$
  select case
    when p_role in ('admin', 'gerance') then h2o_tous_modules()
    when p_role = 'reception' then array(select m from unnest(h2o_tous_modules()) m where m not in ('tresorerie', 'personnel', 'paie'))
    else '{}'::text[] end
$fn$;

create or replace function h2o_modules_effectifs(p_role text, p_modules text[])
returns text[] language sql immutable as $fn$
  select case when p_role = 'admin' then h2o_tous_modules()
              when p_modules is not null then array(select m from unnest(p_modules) m where m = any(h2o_tous_modules()))
              else h2o_modules_defaut(p_role) end
$fn$;

create or replace function h2o_a_module(p_module text)
returns boolean language sql stable security definer set search_path = public as $fn$
  select coalesce((select p_module = any(h2o_modules_effectifs(role, modules)) from profiles where id = auth.uid()), false)
$fn$;

create or replace function h2o_mes_acces()
returns jsonb language sql stable security definer set search_path = public as $fn$
  select coalesce((select jsonb_build_object('role', role, 'modules', to_jsonb(h2o_modules_effectifs(role, modules))) from profiles where id = auth.uid()),
                  jsonb_build_object('role', null, 'modules', '[]'::jsonb))
$fn$;

revoke execute on function h2o_a_module(text), h2o_mes_acces() from public, anon;
grant execute on function h2o_a_module(text), h2o_mes_acces() to authenticated;

-- ── 3. Protection dans la base des modules sensibles ───────
drop policy if exists employes_gestion on employes;
create policy employes_gestion on employes for all using (h2o_a_module('personnel')) with check (h2o_a_module('personnel'));
drop policy if exists parametres_paie_gestion on parametres_paie;
create policy parametres_paie_gestion on parametres_paie for all using (h2o_a_module('paie')) with check (h2o_a_module('paie'));
drop policy if exists fiches_paie_gestion on fiches_paie;
create policy fiches_paie_gestion on fiches_paie for all using (h2o_a_module('paie')) with check (h2o_a_module('paie'));
drop policy if exists tresorerie_gestion on tresorerie;
create policy tresorerie_gestion on tresorerie for all using (h2o_a_module('tresorerie')) with check (h2o_a_module('tresorerie'));

-- ── 4. Liste des utilisateurs avec leurs modules ───────────
drop function if exists h2o_utilisateurs();
create or replace function h2o_utilisateurs()
returns table (id uuid, email text, role text, created_at timestamptz, last_sign_in_at timestamptz, desactive boolean, modules text[], effectifs text[])
language plpgsql stable security definer set search_path = public as $fn$
begin
  if not h2o_est_admin() then raise exception 'Réservé à l''administrateur.' using errcode = 'P0001'; end if;
  return query
    select u.id, u.email::text, p.role, u.created_at, u.last_sign_in_at,
           (u.banned_until is not null and u.banned_until > now()),
           p.modules, h2o_modules_effectifs(p.role, p.modules)
    from auth.users u left join profiles p on p.id = u.id
    order by (p.role = 'admin') desc nulls last, u.created_at;
end;
$fn$;

create or replace function h2o_definir_modules(p_id uuid, p_modules text[])
returns void language plpgsql security definer set search_path = public as $fn$
declare v_role text; v_avant text[];
begin
  if not h2o_est_admin() then raise exception 'Réservé à l''administrateur.' using errcode = 'P0001'; end if;
  select role, modules into v_role, v_avant from profiles where id = p_id;
  if v_role is null then raise exception 'Cet utilisateur n''a pas de rôle : attribuez-lui d''abord un rôle.' using errcode = 'P0001'; end if;
  if v_role = 'admin' and p_modules is not null then raise exception 'Un administrateur a accès à tous les modules.' using errcode = 'P0001'; end if;
  if p_modules is not null and not (p_modules <@ h2o_tous_modules()) then raise exception 'Module inconnu.' using errcode = 'P0001'; end if;
  update profiles set modules = p_modules where id = p_id;
  perform h2o_journaliser_utilisateur('modification', p_id,
    jsonb_build_object('modules', coalesce(to_jsonb(v_avant), '"par défaut du rôle"'::jsonb)),
    jsonb_build_object('modules', coalesce(to_jsonb(p_modules), '"par défaut du rôle"'::jsonb)));
end;
$fn$;

revoke execute on function h2o_utilisateurs(), h2o_definir_modules(uuid, text[]) from public, anon;
grant execute on function h2o_utilisateurs(), h2o_definir_modules(uuid, text[]) to authenticated;

notify pgrst, 'reload schema';
