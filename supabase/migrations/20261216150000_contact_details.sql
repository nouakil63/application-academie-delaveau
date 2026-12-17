-- Coordonnées des familles : téléphone et adresse de l'élève, téléphone de chaque parent.
-- Tout est facultatif en base : les comptes déjà créés les renseignent à leur prochaine connexion.

alter table public.students add column if not exists phone text;
alter table public.students add column if not exists address text;
alter table public.students add column if not exists postal_code text;
alter table public.students add column if not exists city text;
alter table public.profiles add column if not exists phone text;

alter table public.students drop constraint if exists students_contact_length;
alter table public.students add constraint students_contact_length check (
  char_length(phone) <= 30 and char_length(address) <= 200
  and char_length(postal_code) <= 12 and char_length(city) <= 100
);
alter table public.profiles drop constraint if exists profiles_phone_length;
alter table public.profiles add constraint profiles_phone_length check (char_length(phone) <= 30);

-- L'inscription recopie les coordonnées saisies dans le formulaire.
-- Elles sont tronquées ici pour qu'une saisie trop longue ne fasse jamais échouer la création du compte.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  selected_role public.user_role;
  meta jsonb := coalesce(new.raw_user_meta_data, '{}'::jsonb);
begin
  selected_role := case when meta->>'role'='parent' then 'parent'::public.user_role else 'student'::public.user_role end;
  insert into public.profiles(id, full_name, role, phone)
  values(new.id, coalesce(meta->>'full_name','Compte'), selected_role,
         case when selected_role='parent' then left(nullif(trim(meta->>'phone'),''),30) end);
  if selected_role='student' then
    insert into public.students(user_id,full_name,birth_date,academy_group,horse_name,horse_age,horse_height,horse_partnership,horse_experience,phone,address,postal_code,city)
    values(new.id,coalesce(meta->>'full_name','Élève'),nullif(meta->>'birth_date','')::date,meta->>'academy_group',meta->>'horse_name',nullif(meta->>'horse_age','')::integer,nullif(meta->>'horse_height','')::integer,meta->>'horse_partnership',meta->>'horse_experience',
           left(nullif(trim(meta->>'phone'),''),30),left(nullif(trim(meta->>'address'),''),200),left(nullif(trim(meta->>'postal_code'),''),12),left(nullif(trim(meta->>'city'),''),100));
  end if;
  return new;
end;
$$;

-- Un parent enregistre son propre téléphone. On passe par une fonction plutôt que par une
-- règle de modification sur profiles : une telle règle laisserait aussi changer son rôle.
create or replace function public.update_my_phone(new_phone text)
returns void language plpgsql security definer set search_path = public
as $$
begin
  if auth.uid() is null then raise exception 'Connexion requise'; end if;
  update public.profiles set phone = left(nullif(trim(new_phone),''),30) where id = auth.uid();
end;
$$;

revoke execute on function public.update_my_phone(text) from public, anon;
grant execute on function public.update_my_phone(text) to authenticated;

-- Pour l'équipe uniquement : l'e-mail de connexion de chaque élève et ses parents rattachés
-- (nom, e-mail, téléphone). Les e-mails vivent dans auth.users, hors de portée de l'application.
create or replace function public.student_contacts()
returns table(student_id uuid, email text, parents jsonb)
language sql stable security definer set search_path = public
as $$
  select s.id,
         u.email::text,
         coalesce((
           select jsonb_agg(jsonb_build_object('name',p.full_name,'email',pu.email,'phone',p.phone) order by p.full_name)
           from public.parent_students ps
           join public.profiles p on p.id=ps.parent_id
           left join auth.users pu on pu.id=ps.parent_id
           where ps.student_id=s.id
         ),'[]'::jsonb)
  from public.students s
  left join auth.users u on u.id=s.user_id
  where public.is_staff();
$$;

revoke execute on function public.student_contacts() from public, anon;
grant execute on function public.student_contacts() to authenticated;
