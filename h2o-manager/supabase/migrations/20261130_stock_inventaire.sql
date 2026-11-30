-- ============================================================
-- Stock & inventaire (fiches de point-vente boissons / nourriture)
--   • stock_produits   : liste des produits suivis (prix unitaire, seuil d'alerte)
--   • stock_mouvements : entrées (achats), sorties (vendu), pertes, ajustements d'inventaire
--   • stock_inventaires / stock_inventaire_lignes : historique des inventaires physiques
-- Idempotente. À appliquer via Supabase > SQL Editor
-- ============================================================

create table if not exists stock_produits (
  id            uuid primary key default gen_random_uuid(),
  nom           text not null,
  categorie     text not null default 'boisson' check (categorie in ('boisson', 'nourriture')),
  prix_unitaire integer not null default 0 check (prix_unitaire >= 0),
  seuil_alerte  integer not null default 0 check (seuil_alerte >= 0),
  sans_stock    boolean not null default false,   -- prestation (ex. piscine) : on compte les ventes, pas de reste
  actif         boolean not null default true,
  ordre         integer not null default 0,
  created_at    timestamptz not null default now()
);

create table if not exists stock_mouvements (
  id          uuid primary key default gen_random_uuid(),
  produit_id  uuid not null references stock_produits(id) on delete cascade,
  date        date not null default current_date,
  type        text not null check (type in ('entree', 'sortie', 'perte', 'ajustement')),
  quantite    integer not null,                  -- positif ; négatif possible seulement pour un ajustement
  note        text,
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now(),
  constraint stock_mouvements_quantite_ok check (type = 'ajustement' or quantite > 0)
);
create index if not exists idx_stock_mouvements_produit_date on stock_mouvements (produit_id, date);

create table if not exists stock_inventaires (
  id          uuid primary key default gen_random_uuid(),
  date        date not null default current_date,
  categorie   text not null check (categorie in ('boisson', 'nourriture')),
  note        text,
  nb_ecarts   integer not null default 0,
  valeur_ecart integer not null default 0,       -- FCFA, négatif = manque
  created_by  uuid default auth.uid(),
  created_at  timestamptz not null default now()
);

create table if not exists stock_inventaire_lignes (
  id            uuid primary key default gen_random_uuid(),
  inventaire_id uuid not null references stock_inventaires(id) on delete cascade,
  produit_id    uuid references stock_produits(id) on delete set null,
  produit_nom   text not null,
  theorique     integer not null,
  compte        integer not null,
  ecart         integer not null,
  prix_unitaire integer not null default 0
);
create index if not exists idx_stock_inv_lignes on stock_inventaire_lignes (inventaire_id);

alter table stock_produits           enable row level security;
alter table stock_mouvements         enable row level security;
alter table stock_inventaires        enable row level security;
alter table stock_inventaire_lignes  enable row level security;

drop policy if exists "auth_stock_produits"  on stock_produits;
drop policy if exists "auth_stock_mouvements" on stock_mouvements;
drop policy if exists "auth_stock_inventaires" on stock_inventaires;
drop policy if exists "auth_stock_inv_lignes" on stock_inventaire_lignes;
create policy "auth_stock_produits"   on stock_produits          for all to authenticated using (true) with check (true);
create policy "auth_stock_mouvements" on stock_mouvements        for all to authenticated using (true) with check (true);
create policy "auth_stock_inventaires" on stock_inventaires      for all to authenticated using (true) with check (true);
create policy "auth_stock_inv_lignes" on stock_inventaire_lignes for all to authenticated using (true) with check (true);

-- Produits des fiches d'octobre (prix et stocks à saisir dans l'application)
insert into stock_produits (nom, categorie, ordre, sans_stock)
select nom, categorie, ordre, sans_stock from (values
  ('Guinness','boisson',1,false), ('Desperados','boisson',2,false), ('Castel Beer','boisson',3,false),
  ('Beaufort','boisson',4,false), ('Heineken','boisson',5,false), ('Rhino','boisson',6,false),
  ('Dopel Énergie','boisson',7,false), ('Coca-Cola','boisson',8,false), ('Sucrerie','boisson',9,false),
  ('Orangina','boisson',10,false), ('Eau','boisson',11,false), ('Jus nature','boisson',12,false),
  ('Budweiser','boisson',13,false), ('Malta','boisson',14,false), ('Menthe au lait','boisson',15,false),
  ('Cocktail','boisson',16,false), ('Vin blanc 1','boisson',17,false), ('Vin blanc 2','boisson',18,false),
  ('Vin blanc 3','boisson',19,false), ('Vin rouge 1','boisson',20,false), ('Vin rouge 2','boisson',21,false),
  ('Vin rouge 3','boisson',22,false), ('Liqueur tournée','boisson',23,false),
  ('Liqueur bouteille entière','boisson',24,false), ('Cody''s Énergie','boisson',25,false),
  ('Poisson tilapia gros','nourriture',1,false), ('Poisson tilapia moyen','nourriture',2,false),
  ('Poisson tilapia petit','nourriture',3,false), ('Poulet entier','nourriture',4,false),
  ('Poulet demi','nourriture',5,false), ('Poulet pondeuse','nourriture',6,false), ('Pintade','nourriture',7,false),
  ('Escargot','nourriture',8,false), ('Saucisse de Toulouse','nourriture',9,false),
  ('Croupion de dinde','nourriture',10,false), ('Gambas','nourriture',11,false), ('Alloco','nourriture',12,false),
  ('Frites','nourriture',13,false), ('Igname','nourriture',14,false), ('Riz','nourriture',15,false),
  ('Attiéké','nourriture',16,false), ('Petit déjeuner','nourriture',17,false),
  ('Piscine grand','nourriture',18,true), ('Piscine petit','nourriture',19,true)
) as v(nom, categorie, ordre, sans_stock)
where not exists (select 1 from stock_produits);

notify pgrst, 'reload schema';
