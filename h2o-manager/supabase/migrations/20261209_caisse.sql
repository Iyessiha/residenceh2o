-- ============================================================
-- Trésorerie : deuxième compte « Caisse » (rechargeable, avec ses propres dépenses)
--   • tresorerie.compte        : 'principal' (défaut) ou 'caisse'
--   • tresorerie.transfert_id  : relie les deux lignes d'une recharge (principal -> caisse)
--     Un transfert n'est ni une vraie dépense ni une vraie recette : il est exclu des totaux
--     (rapports, tableau de bord). Les dépenses payées depuis la caisse restent de vraies dépenses.
--   • supprimer une ligne d'un transfert supprime l'autre ; un transfert ne se modifie pas
-- Idempotente. À appliquer via Supabase > SQL Editor
-- ============================================================

alter table tresorerie add column if not exists compte text not null default 'principal';
alter table tresorerie add column if not exists transfert_id uuid;

do $fn$
begin
  if not exists (select 1 from pg_constraint where conname = 'tresorerie_compte_check') then
    alter table tresorerie add constraint tresorerie_compte_check check (compte in ('principal', 'caisse'));
  end if;
end
$fn$;

create index if not exists idx_tresorerie_compte on tresorerie(compte, date desc);
create index if not exists idx_tresorerie_transfert on tresorerie(transfert_id) where transfert_id is not null;

create or replace function h2o_tresorerie_transfert_suppression()
returns trigger language plpgsql set search_path = public as $fn$
begin
  if old.transfert_id is not null then
    delete from tresorerie where transfert_id = old.transfert_id and id <> old.id;
  end if;
  return old;
end;
$fn$;

drop trigger if exists trg_tresorerie_transfert_suppression on tresorerie;
create trigger trg_tresorerie_transfert_suppression
  after delete on tresorerie
  for each row execute function h2o_tresorerie_transfert_suppression();

create or replace function h2o_tresorerie_transfert_fige()
returns trigger language plpgsql set search_path = public as $fn$
begin
  if old.transfert_id is not null
     and (new.montant <> old.montant or new.type <> old.type or new.compte <> old.compte or new.transfert_id is distinct from old.transfert_id) then
    raise exception 'Un transfert ne se modifie pas : supprimez-le et refaites la recharge.';
  end if;
  return new;
end;
$fn$;

drop trigger if exists trg_tresorerie_transfert_fige on tresorerie;
create trigger trg_tresorerie_transfert_fige
  before update on tresorerie
  for each row execute function h2o_tresorerie_transfert_fige();

notify pgrst, 'reload schema';
