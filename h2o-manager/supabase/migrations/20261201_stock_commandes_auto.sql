-- ============================================================
-- Stock : les commandes du restaurant déduisent automatiquement le stock
--   • une commande « servie » ou « payée » crée des sorties de stock (une par produit)
--   • reconnaissance du produit : lien direct (bouton « Ajouter depuis le stock ») ou nom identique
--   • modification de la commande, annulation, retour « en cours » ou suppression → sorties recalculées / retirées
--   • seules les commandes à partir de la date de début du suivi (stock_config) sont prises en compte
-- Idempotente. À appliquer via Supabase > SQL Editor
-- ============================================================

alter table stock_mouvements
  add column if not exists commande_id uuid references commandes_restaurant(id) on delete cascade;
create index if not exists idx_stock_mouvements_commande on stock_mouvements (commande_id);

create table if not exists stock_config (
  id           integer primary key default 1 check (id = 1),
  suivi_depuis date not null default current_date
);
insert into stock_config (id, suivi_depuis) values (1, current_date) on conflict (id) do nothing;
alter table stock_config enable row level security;
drop policy if exists "auth_stock_config" on stock_config;
create policy "auth_stock_config" on stock_config for all to authenticated using (true) with check (true);

create or replace function h2o_stock_sync_commande()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  delete from stock_mouvements where commande_id = new.id;

  if new.statut in ('servie', 'payee')
     and jsonb_typeof(new.lignes) = 'array'
     and new.created_at::date >= coalesce((select suivi_depuis from stock_config where id = 1), current_date) then
    insert into stock_mouvements (produit_id, date, type, quantite, note, commande_id)
    select x.produit_id, new.created_at::date, 'sortie', sum(x.q),
           'Commande' || coalesce(' table ' || nullif(new.table_num, ''), '') || ' — ' || new.nom_client, new.id
    from (
      select m.id as produit_id,
             case when li->>'qte' ~ '^[0-9]+$' then (li->>'qte')::int else 0 end as q
      from jsonb_array_elements(new.lignes) li
      cross join lateral (
        select p.id from stock_produits p
        where p.id::text = li->>'stock_id'
           or (p.actif and lower(trim(p.nom)) = lower(trim(li->>'nom')))
        order by (p.id::text = li->>'stock_id') desc
        limit 1
      ) m
    ) x
    group by x.produit_id
    having sum(x.q) > 0;
  end if;
  return new;
end;
$fn$;

drop trigger if exists trg_stock_sync_commande on commandes_restaurant;
create trigger trg_stock_sync_commande
  after insert or update of statut, lignes on commandes_restaurant
  for each row execute function h2o_stock_sync_commande();

revoke execute on function h2o_stock_sync_commande() from public, anon, authenticated;
notify pgrst, 'reload schema';
