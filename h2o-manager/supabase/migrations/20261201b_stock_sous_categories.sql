-- Stock : sous-catégories pour ranger les produits (Bières, Vins, Volailles…)
-- Idempotente. À appliquer via Supabase > SQL Editor
alter table stock_produits add column if not exists sous_categorie text;

update stock_produits set sous_categorie = case
  when nom in ('Guinness','Desperados','Castel Beer','Beaufort','Heineken','Rhino','Budweiser') then 'Bières'
  when nom in ('Coca-Cola','Sucrerie','Orangina','Malta','Menthe au lait','Jus nature') then 'Sodas & jus'
  when nom in ('Dopel Énergie','Cody''s Énergie') then 'Boissons énergisantes'
  when nom = 'Eau' then 'Eaux'
  when nom = 'Cocktail' then 'Cocktails'
  when nom like 'Vin %' then 'Vins'
  when nom like 'Liqueur%' then 'Liqueurs'
  when nom like 'Poisson%' then 'Poissons'
  when nom in ('Poulet entier','Poulet demi','Poulet pondeuse','Pintade','Croupion de dinde') then 'Volailles'
  when nom in ('Escargot','Gambas','Saucisse de Toulouse') then 'Viandes & fruits de mer'
  when nom in ('Alloco','Frites','Igname','Riz','Attiéké') then 'Accompagnements'
  when nom = 'Petit déjeuner' then 'Petit déjeuner'
  when nom like 'Piscine%' then 'Piscine'
  else sous_categorie end
where coalesce(sous_categorie, '') = '';

notify pgrst, 'reload schema';
