-- Permet à la gérante d'annuler (supprimer) SA PROPRE entrée de stock saisie par erreur, dans les 48 h.
-- La suppression reste tracée dans le Journal (ligne complète conservée). Tout le reste reste réservé à l'admin.
create or replace function h2o_bloquer_suppression()
returns trigger language plpgsql security definer set search_path = public as $fn$
begin
  if pg_trigger_depth() > 1 then return old; end if;
  if auth.uid() is null then return old; end if;
  if not exists (select 1 from profiles where role = 'admin') then return old; end if;
  if h2o_est_admin() then return old; end if;

  if tg_table_name = 'stock_mouvements' and coalesce(to_jsonb(old)->>'commande_id', '') <> '' then return old; end if;
  if tg_table_name = 'stock_mouvements' and old.type = 'entree' and old.created_by = auth.uid()
     and old.created_at > now() - interval '48 hours' then return old; end if;
  if tg_table_name = 'stock_produits' and not exists (select 1 from stock_mouvements where produit_id = old.id) then return old; end if;

  raise exception 'Suppression réservée à l''administrateur. Pour une entrée de stock saisie par erreur : annulation possible par son auteur pendant 48 h. Sinon, corrigez par un ajustement avec motif.' using errcode = 'P0001';
end;
$fn$;
revoke execute on function h2o_bloquer_suppression() from public, anon, authenticated;
notify pgrst, 'reload schema';
