-- ============================================================
-- Contrôle & traçabilité (lot 1)
--   • Journal d'audit : qui a créé / modifié / supprimé quoi, quand, avant → après (lisible par l'admin seulement)
--   • Suppressions définitives réservées à l'admin (les autres annulent : statut « annulé »)
--   • Stock : un motif (note) est obligatoire pour une perte ou un ajustement
-- Sécurité : tant qu'aucun compte « admin » n'existe, rien n'est bloqué (pas de verrouillage accidentel).
-- Idempotente. À appliquer via Supabase > SQL Editor
-- ============================================================

-- ── Journal ────────────────────────────────────────────────
create table if not exists audit_journal (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  user_id     uuid,
  user_email  text,
  user_role   text,
  table_nom   text not null,
  action      text not null check (action in ('creation', 'modification', 'suppression')),
  ligne_id    text,
  avant       jsonb,
  apres       jsonb
);
create index if not exists idx_audit_journal_at on audit_journal (at desc);
create index if not exists idx_audit_journal_table on audit_journal (table_nom, at desc);

alter table audit_journal enable row level security;
drop policy if exists audit_journal_lecture_admin on audit_journal;

-- Admin ? (security definer : lit profiles quel que soit l'appelant)
create or replace function h2o_est_admin()
returns boolean language sql stable security definer set search_path = public as $fn$
  select coalesce((select role = 'admin' from profiles where id = auth.uid()), false)
$fn$;
revoke execute on function h2o_est_admin() from public, anon;
grant execute on function h2o_est_admin() to authenticated;

create policy audit_journal_lecture_admin on audit_journal for select to authenticated using (h2o_est_admin());
-- aucune politique d'écriture : seul le déclencheur (security definer) écrit ; personne ne modifie ni n'efface le journal
revoke insert, update, delete, truncate on audit_journal from anon, authenticated;

create or replace function h2o_audit_trace()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_avant jsonb; v_apres jsonb; v_diff_a jsonb; v_diff_b jsonb; v_id text; v_mail text; v_role text; v_ligne jsonb;
begin
  if tg_op = 'DELETE' then
    v_avant := to_jsonb(old); v_ligne := v_avant;
  elsif tg_op = 'INSERT' then
    v_apres := to_jsonb(new); v_ligne := v_apres;
  else
    v_avant := to_jsonb(old); v_apres := to_jsonb(new); v_ligne := v_apres;
    -- ne garder que les champs modifiés (hors updated_at)
    select coalesce(jsonb_object_agg(k, v_avant->k), '{}'::jsonb), coalesce(jsonb_object_agg(k, v_apres->k), '{}'::jsonb)
      into v_diff_a, v_diff_b
    from jsonb_object_keys(v_apres) k
    where k <> 'updated_at' and (v_avant->k) is distinct from (v_apres->k);
    if v_diff_b = '{}'::jsonb then return null; end if;
    v_avant := v_diff_a; v_apres := v_diff_b;
  end if;
  v_id := v_ligne->>'id';

  -- les lignes de stock générées automatiquement par les commandes ne sont pas tracées une à une
  if tg_table_name = 'stock_mouvements' and coalesce(v_ligne->>'commande_id', '') <> '' then return null; end if;

  select email into v_mail from auth.users where id = auth.uid();
  select role into v_role from profiles where id = auth.uid();
  insert into audit_journal (user_id, user_email, user_role, table_nom, action, ligne_id, avant, apres)
  values (auth.uid(), v_mail, v_role, tg_table_name,
          case tg_op when 'INSERT' then 'creation' when 'UPDATE' then 'modification' else 'suppression' end,
          v_id, v_avant, v_apres);
  return null;
end;
$fn$;
revoke execute on function h2o_audit_trace() from public, anon, authenticated;

-- ── Suppressions réservées à l'admin ───────────────────────
create or replace function h2o_bloquer_suppression()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if pg_trigger_depth() > 1 then return old; end if;                       -- effet automatique d'une autre opération (factures liées, sorties de stock…)
  if auth.uid() is null then return old; end if;                           -- éditeur SQL / serveur
  if not exists (select 1 from profiles where role = 'admin') then return old; end if;   -- pas d'admin défini : on ne bloque pas
  if h2o_est_admin() then return old; end if;

  if tg_table_name = 'stock_mouvements' and coalesce(to_jsonb(old)->>'commande_id', '') <> '' then return old; end if;
  if tg_table_name = 'stock_produits' and not exists (select 1 from stock_mouvements where produit_id = old.id) then return old; end if;   -- produit créé par erreur, sans historique

  raise exception 'Suppression réservée à l''administrateur. Utilisez « Annuler » (statut annulé), ou corrigez par un ajustement avec motif.' using errcode = 'P0001';
end;
$fn$;
revoke execute on function h2o_bloquer_suppression() from public, anon, authenticated;

-- ── Stock : motif obligatoire pour une perte / un ajustement ──
create or replace function h2o_stock_motif()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if new.type in ('perte', 'ajustement') and new.commande_id is null and length(trim(coalesce(new.note, ''))) < 3 then
    raise exception 'Indiquez le motif (note) pour une perte ou un ajustement.' using errcode = 'P0001';
  end if;
  return new;
end;
$fn$;
revoke execute on function h2o_stock_motif() from public, anon, authenticated;
drop trigger if exists trg_stock_motif on stock_mouvements;
create trigger trg_stock_motif before insert on stock_mouvements for each row execute function h2o_stock_motif();

-- ── Pose des déclencheurs (uniquement sur les tables qui existent) ──
do $fn$
declare t text;
begin
  foreach t in array array['reservations','factures','commandes_restaurant','evenements','ventes','options_sejour',
                           'stock_mouvements','stock_produits','stock_inventaires','tresorerie','fiches_paie','employes']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trg_audit_trace on %I', t);
      execute format('create trigger trg_audit_trace after insert or update or delete on %I for each row execute function h2o_audit_trace()', t);
      execute format('drop trigger if exists trg_bloquer_suppression on %I', t);
      execute format('create trigger trg_bloquer_suppression before delete on %I for each row execute function h2o_bloquer_suppression()', t);
    end if;
  end loop;
end
$fn$;

notify pgrst, 'reload schema';
