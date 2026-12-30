-- ============================================================
-- Utilisateurs & accès (page « Utilisateurs & accès », admin seulement)
--   • liste des comptes de connexion avec rôle, dernière connexion, statut
--   • création d'un compte, changement de rôle, nouveau mot de passe, désactivation / réactivation
--   • chaque action est écrite dans le journal d'audit (jamais le mot de passe)
-- Prérequis : 20261230_audit_journal.sql. Idempotente. À appliquer via Supabase > SQL Editor
-- ============================================================

create extension if not exists pgcrypto;

create or replace function h2o_utilisateurs()
returns table (id uuid, email text, role text, created_at timestamptz, last_sign_in_at timestamptz, desactive boolean)
language plpgsql stable security definer set search_path = public as $fn$
begin
  if not h2o_est_admin() then raise exception 'Réservé à l''administrateur.' using errcode = 'P0001'; end if;
  return query
    select u.id, u.email::text, p.role, u.created_at, u.last_sign_in_at,
           (u.banned_until is not null and u.banned_until > now())
    from auth.users u left join profiles p on p.id = u.id
    order by (p.role = 'admin') desc nulls last, u.created_at;
end;
$fn$;

create or replace function h2o_journaliser_utilisateur(p_action text, p_id uuid, p_avant jsonb, p_apres jsonb)
returns void language plpgsql security definer set search_path = public as $fn$
begin
  insert into audit_journal (user_id, user_email, user_role, table_nom, action, ligne_id, avant, apres)
  values (auth.uid(), (select email from auth.users where id = auth.uid()), (select role from profiles where id = auth.uid()),
          'utilisateurs', p_action, p_id::text, p_avant, p_apres);
end;
$fn$;

create or replace function h2o_creer_utilisateur(p_email text, p_mot_de_passe text, p_role text)
returns uuid language plpgsql security definer set search_path = public, extensions as $fn$
declare v_id uuid := gen_random_uuid(); v_email text := lower(trim(p_email));
begin
  if not h2o_est_admin() then raise exception 'Réservé à l''administrateur.' using errcode = 'P0001'; end if;
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'Adresse e-mail invalide.' using errcode = 'P0001'; end if;
  if length(coalesce(p_mot_de_passe, '')) < 8 then raise exception 'Le mot de passe doit contenir au moins 8 caractères.' using errcode = 'P0001'; end if;
  if p_role not in ('admin', 'gerance', 'reception') then raise exception 'Rôle invalide.' using errcode = 'P0001'; end if;
  if exists (select 1 from auth.users where lower(email) = v_email) then raise exception 'Ce compte existe déjà.' using errcode = 'P0001'; end if;

  insert into auth.users (instance_id, id, aud, role, email, encrypted_password, email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
                          created_at, updated_at, confirmation_token, email_change, email_change_token_new, recovery_token)
  values ('00000000-0000-0000-0000-000000000000', v_id, 'authenticated', 'authenticated', v_email,
          crypt(p_mot_de_passe, gen_salt('bf')), now(), '{"provider":"email","providers":["email"]}'::jsonb, '{}'::jsonb, now(), now(), '', '', '', '');
  insert into auth.identities (id, user_id, provider_id, identity_data, provider, last_sign_in_at, created_at, updated_at)
  values (gen_random_uuid(), v_id, v_id::text, jsonb_build_object('sub', v_id::text, 'email', v_email, 'email_verified', true), 'email', now(), now(), now());
  insert into profiles (id, role) values (v_id, p_role) on conflict (id) do update set role = excluded.role;

  perform h2o_journaliser_utilisateur('creation', v_id, null, jsonb_build_object('email', v_email, 'role', p_role));
  return v_id;
end;
$fn$;

create or replace function h2o_definir_role(p_id uuid, p_role text)
returns void language plpgsql security definer set search_path = public as $fn$
declare v_ancien text;
begin
  if not h2o_est_admin() then raise exception 'Réservé à l''administrateur.' using errcode = 'P0001'; end if;
  if p_role not in ('admin', 'gerance', 'reception') then raise exception 'Rôle invalide.' using errcode = 'P0001'; end if;
  select role into v_ancien from profiles where id = p_id;
  if v_ancien = 'admin' and p_role <> 'admin' and (select count(*) from profiles where role = 'admin') <= 1 then
    raise exception 'Impossible : il doit rester au moins un administrateur.' using errcode = 'P0001';
  end if;
  insert into profiles (id, role) values (p_id, p_role) on conflict (id) do update set role = excluded.role;
  perform h2o_journaliser_utilisateur('modification', p_id, jsonb_build_object('role', v_ancien), jsonb_build_object('role', p_role));
end;
$fn$;

create or replace function h2o_changer_mot_de_passe(p_id uuid, p_mot_de_passe text)
returns void language plpgsql security definer set search_path = public, extensions as $fn$
begin
  if not h2o_est_admin() then raise exception 'Réservé à l''administrateur.' using errcode = 'P0001'; end if;
  if length(coalesce(p_mot_de_passe, '')) < 8 then raise exception 'Le mot de passe doit contenir au moins 8 caractères.' using errcode = 'P0001'; end if;
  update auth.users set encrypted_password = crypt(p_mot_de_passe, gen_salt('bf')), updated_at = now() where id = p_id;
  if not found then raise exception 'Compte introuvable.' using errcode = 'P0001'; end if;
  delete from auth.sessions where user_id = p_id;     -- déconnecte les appareils déjà ouverts
  perform h2o_journaliser_utilisateur('modification', p_id, null, jsonb_build_object('mot_de_passe', 'changé'));
end;
$fn$;

create or replace function h2o_desactiver_utilisateur(p_id uuid, p_desactive boolean)
returns void language plpgsql security definer set search_path = public as $fn$
begin
  if not h2o_est_admin() then raise exception 'Réservé à l''administrateur.' using errcode = 'P0001'; end if;
  if p_id = auth.uid() and p_desactive then raise exception 'Vous ne pouvez pas désactiver votre propre compte.' using errcode = 'P0001'; end if;
  update auth.users set banned_until = case when p_desactive then 'infinity'::timestamptz else null end, updated_at = now() where id = p_id;
  if not found then raise exception 'Compte introuvable.' using errcode = 'P0001'; end if;
  if p_desactive then delete from auth.sessions where user_id = p_id; end if;
  perform h2o_journaliser_utilisateur('modification', p_id, null, jsonb_build_object('acces', case when p_desactive then 'désactivé' else 'réactivé' end));
end;
$fn$;

revoke execute on function h2o_utilisateurs(), h2o_creer_utilisateur(text, text, text), h2o_definir_role(uuid, text),
  h2o_changer_mot_de_passe(uuid, text), h2o_desactiver_utilisateur(uuid, boolean), h2o_journaliser_utilisateur(text, uuid, jsonb, jsonb)
  from public, anon;
grant execute on function h2o_utilisateurs(), h2o_creer_utilisateur(text, text, text), h2o_definir_role(uuid, text),
  h2o_changer_mot_de_passe(uuid, text), h2o_desactiver_utilisateur(uuid, boolean) to authenticated;
revoke execute on function h2o_journaliser_utilisateur(text, uuid, jsonb, jsonb) from authenticated;

notify pgrst, 'reload schema';
