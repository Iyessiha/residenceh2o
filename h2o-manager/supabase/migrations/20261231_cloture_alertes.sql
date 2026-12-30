-- ============================================================
-- Contrôle (lot 2)
--   • Clôture mensuelle : le rapport du mois et la fiche de stock sont figés (empreinte SHA-256 vérifiable)
--   • Mois clôturé : stock, trésorerie et commandes de ce mois ne sont plus modifiables que par l'admin
--   • Alertes à l'admin : facture modifiée après paiement, commande annulée après service,
--     perte / ajustement de stock, inventaire avec écart, réservation annulée (par un non-admin)
-- Prérequis : 20261230_audit_journal.sql. Idempotente. À appliquer via Supabase > SQL Editor
-- ============================================================

create extension if not exists pgcrypto;

create or replace function h2o_est_gestion()
returns boolean language sql stable security definer set search_path = public as $fn$
  select coalesce((select role in ('admin', 'gerance') from profiles where id = auth.uid()), false)
$fn$;
revoke execute on function h2o_est_gestion() from public, anon;
grant execute on function h2o_est_gestion() to authenticated;

-- ── Clôtures ───────────────────────────────────────────────
create table if not exists clotures (
  id           uuid primary key default gen_random_uuid(),
  mois         text not null unique check (mois ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  closed_at    timestamptz not null default now(),
  closed_by    uuid default auth.uid(),
  closed_email text,
  rapport      jsonb not null,
  stock        jsonb,
  note         text,
  empreinte    text not null default ''
);
alter table clotures enable row level security;
drop policy if exists clotures_lecture on clotures;
drop policy if exists clotures_ajout_admin on clotures;
create policy clotures_lecture on clotures for select to authenticated using (h2o_est_gestion());
create policy clotures_ajout_admin on clotures for insert to authenticated with check (h2o_est_admin());
revoke update, delete, truncate on clotures from anon, authenticated;

create or replace function h2o_empreinte_cloture(p_mois text, p_rapport jsonb, p_stock jsonb)
returns text language sql immutable set search_path = public, extensions as $fn$
  select encode(digest(convert_to(p_mois || '|' || p_rapport::text || '|' || coalesce(p_stock::text, ''), 'UTF8'), 'sha256'), 'hex')
$fn$;

create or replace function h2o_cloture_avant_ajout()
returns trigger language plpgsql security definer set search_path = public, extensions as $fn$
begin
  if auth.uid() is not null and not h2o_est_admin() then
    raise exception 'Seul l''administrateur peut clôturer un mois.' using errcode = 'P0001';
  end if;
  if new.mois >= to_char(current_date, 'YYYY-MM') then
    raise exception 'On ne peut clôturer qu''un mois terminé.' using errcode = 'P0001';
  end if;
  new.closed_at := now();
  new.closed_by := auth.uid();
  select email into new.closed_email from auth.users where id = auth.uid();
  new.empreinte := h2o_empreinte_cloture(new.mois, new.rapport, new.stock);
  return new;
end;
$fn$;
revoke execute on function h2o_cloture_avant_ajout() from public, anon, authenticated;
drop trigger if exists trg_cloture_avant_ajout on clotures;
create trigger trg_cloture_avant_ajout before insert on clotures for each row execute function h2o_cloture_avant_ajout();

-- une clôture ne se modifie ni ne se supprime (même pas par l'admin depuis l'application)
create or replace function h2o_cloture_immuable()
returns trigger language plpgsql as $fn$
begin
  if auth.uid() is not null then
    raise exception 'Une clôture est définitive.' using errcode = 'P0001';
  end if;
  return coalesce(new, old);
end;
$fn$;
drop trigger if exists trg_cloture_immuable on clotures;
create trigger trg_cloture_immuable before update or delete on clotures for each row execute function h2o_cloture_immuable();

-- Vérifie que le contenu figé n'a pas été touché
create or replace function h2o_verifier_cloture(p_id uuid)
returns boolean language sql stable security definer set search_path = public, extensions as $fn$
  select h2o_est_gestion() and exists (
    select 1 from clotures c where c.id = p_id and c.empreinte = h2o_empreinte_cloture(c.mois, c.rapport, c.stock))
$fn$;
revoke execute on function h2o_verifier_cloture(uuid) from public, anon;
grant execute on function h2o_verifier_cloture(uuid) to authenticated;

-- ── Verrou : un mois clôturé n'est plus modifiable que par l'admin ──
create or replace function h2o_verrou_cloture()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_row jsonb; v_date date; v_mois text; v_cas text[];
begin
  if pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  if auth.uid() is null then return coalesce(new, old); end if;
  if h2o_est_admin() then return coalesce(new, old); end if;

  if tg_op = 'INSERT' then v_cas := array['n'];
  elsif tg_op = 'DELETE' then v_cas := array['o'];
  else v_cas := array['o', 'n']; end if;

  foreach v_mois in array v_cas loop
    if v_mois = 'o' then v_row := to_jsonb(old); else v_row := to_jsonb(new); end if;
    if tg_table_name = 'commandes_restaurant' then v_date := (v_row->>'created_at')::timestamptz::date;
    else v_date := (v_row->>'date')::date; end if;
    if v_date is not null and exists (select 1 from clotures where mois = to_char(v_date, 'YYYY-MM')) then
      raise exception 'Le mois de % est clôturé : seul l''administrateur peut le modifier.', to_char(v_date, 'MM/YYYY') using errcode = 'P0001';
    end if;
  end loop;
  return coalesce(new, old);
end;
$fn$;
revoke execute on function h2o_verrou_cloture() from public, anon, authenticated;

do $fn$
declare t text;
begin
  foreach t in array array['stock_mouvements', 'tresorerie', 'commandes_restaurant'] loop
    if to_regclass('public.' || t) is not null then
      execute format('drop trigger if exists trg_verrou_cloture on %I', t);
      execute format('create trigger trg_verrou_cloture before insert or update or delete on %I for each row execute function h2o_verrou_cloture()', t);
    end if;
  end loop;
end
$fn$;

-- ── Alertes à l'admin (via le journal) ─────────────────────
create or replace function h2o_alerte_audit()
returns trigger language plpgsql security definer set search_path = public as $fn$
declare
  v_titre text; v_detail text; v_service text; v_montant integer; v_nom text; v_num text; v_prod text; v_qte integer; v_prix integer;
begin
  begin
    if coalesce(new.user_role, '') = 'admin' then return null; end if;

    if new.table_nom = 'factures' and new.action = 'modification'
       and (new.apres ? 'montant_total' or new.apres ? 'montant_paye' or new.apres ? 'statut')
       and (coalesce(new.avant->>'statut', '') in ('paye', 'partiel') or new.apres ? 'montant_total' or new.apres ? 'montant_paye') then
      select numero, nom_client into v_num, v_nom from factures where id::text = new.ligne_id;
      v_titre := 'Facture modifiée'; v_service := 'Facturation';
      v_detail := coalesce(v_num, '') || ' · ' || coalesce(v_nom, '') || ' · par ' || coalesce(new.user_email, '?');
      v_montant := nullif(new.apres->>'montant_paye', '')::integer;

    elsif new.table_nom = 'commandes_restaurant' and new.action = 'modification'
          and new.apres->>'statut' = 'annulee' and coalesce(new.avant->>'statut', '') in ('servie', 'payee') then
      select nom_client, montant_total into v_nom, v_montant from commandes_restaurant where id::text = new.ligne_id;
      v_titre := 'Commande annulée après service'; v_service := 'Restaurant';
      v_detail := coalesce(v_nom, '') || ' · par ' || coalesce(new.user_email, '?');

    elsif new.table_nom = 'reservations' and new.action = 'modification' and new.apres->>'statut' = 'annule'
          and coalesce(new.avant->>'statut', '') <> 'annule' then
      select nom_client, montant_total into v_nom, v_montant from reservations where id::text = new.ligne_id;
      v_titre := 'Réservation annulée'; v_service := 'Hébergement';
      v_detail := coalesce(v_nom, '') || ' · par ' || coalesce(new.user_email, '?');

    elsif new.table_nom = 'stock_mouvements' and new.action = 'creation'
          and (new.apres->>'type' = 'perte' or (new.apres->>'type' = 'ajustement' and (new.apres->>'quantite')::integer <= -5)) then
      v_qte := abs((new.apres->>'quantite')::integer);
      select nom, prix_unitaire into v_prod, v_prix from stock_produits where id::text = new.apres->>'produit_id';
      v_titre := case when new.apres->>'type' = 'perte' then 'Perte de stock' else 'Ajustement de stock' end;
      v_service := 'Stock'; v_montant := v_qte * coalesce(v_prix, 0);
      v_detail := v_qte || ' × ' || coalesce(v_prod, '?') || ' · motif : ' || coalesce(new.apres->>'note', '—') || ' · par ' || coalesce(new.user_email, '?');

    elsif new.table_nom = 'stock_inventaires' and new.action = 'creation'
          and abs(coalesce((new.apres->>'valeur_ecart')::numeric, 0)) >= 5000 then
      v_titre := 'Inventaire avec écart'; v_service := 'Stock';
      v_montant := abs((new.apres->>'valeur_ecart')::numeric)::integer;
      v_detail := coalesce(new.apres->>'nb_ecarts', '?') || ' écart(s) · par ' || coalesce(new.user_email, '?');
    else
      return null;
    end if;

    insert into notifications (type, titre, client_nom, service, montant, source_table, roles)
    values ('controle', '⚠️ ' || v_titre, coalesce(v_detail, ''), v_service, v_montant, 'audit_journal', array['admin']);
  exception when others then
    raise warning 'alerte contrôle ignorée : %', sqlerrm;
  end;
  return null;
end;
$fn$;
revoke execute on function h2o_alerte_audit() from public, anon, authenticated;
drop trigger if exists trg_alerte_audit on audit_journal;
create trigger trg_alerte_audit after insert on audit_journal for each row execute function h2o_alerte_audit();

notify pgrst, 'reload schema';
