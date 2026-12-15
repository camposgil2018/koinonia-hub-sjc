CREATE TABLE public.member_removals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE,
  email text NOT NULL,
  name text NOT NULL DEFAULT '',
  removed_by uuid,
  removed_at timestamp with time zone NOT NULL DEFAULT now()
);

GRANT SELECT ON public.member_removals TO authenticated;
GRANT ALL ON public.member_removals TO service_role;

ALTER TABLE public.member_removals ENABLE ROW LEVEL SECURITY;

CREATE UNIQUE INDEX member_removals_email_unique_idx
  ON public.member_removals (lower(email));
CREATE INDEX member_removals_removed_by_idx
  ON public.member_removals (removed_by);

CREATE POLICY member_removals_admin_select
  ON public.member_removals
  FOR SELECT
  TO authenticated
  USING (public.has_role((SELECT auth.uid()), 'admin'::public.app_role));

CREATE OR REPLACE FUNCTION public.delete_member(target_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  target_email text;
  target_name text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado';
  END IF;

  IF auth.uid() = target_user_id THEN
    RAISE EXCEPTION 'Você não pode remover a si mesmo';
  END IF;

  IF NOT public.has_role(auth.uid(), 'admin'::public.app_role) THEN
    RAISE EXCEPTION 'Apenas administradores podem remover membros';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.user_roles
    WHERE user_id = target_user_id
      AND role = 'admin'::public.app_role
  ) THEN
    RAISE EXCEPTION 'Administradores não podem ser removidos por esta ação';
  END IF;

  SELECT
    account.email,
    COALESCE(profile.name, split_part(account.email, '@', 1))
  INTO target_email, target_name
  FROM auth.users AS account
  LEFT JOIN public.profiles AS profile ON profile.id = account.id
  WHERE account.id = target_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Membro não encontrado';
  END IF;

  INSERT INTO public.member_removals (user_id, email, name, removed_by)
  VALUES (target_user_id, target_email, target_name, auth.uid());

  -- Remove somente o acesso e os dados de conta. O estado operacional da
  -- igreja permanece intacto para preservar escalas, pedidos e demais históricos.
  DELETE FROM auth.users WHERE id = target_user_id;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_member(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.delete_member(uuid) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'public'
AS $$
BEGIN
  IF NEW.email IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.member_removals
    WHERE lower(email) = lower(NEW.email)
  ) THEN
    RAISE EXCEPTION 'Este cadastro foi removido e não pode ser recriado';
  END IF;

  INSERT INTO public.profiles (id, name, email, phone, ministries, avatar_color)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'name', split_part(NEW.email, '@', 1)),
    NEW.email,
    NEW.raw_user_meta_data->>'phone',
    COALESCE((SELECT array_agg(value::text) FROM jsonb_array_elements_text(COALESCE(NEW.raw_user_meta_data->'ministries','[]'::jsonb)) AS value), '{}'::text[]),
    COALESCE(NEW.raw_user_meta_data->>'avatar_color', '#1e3a5f')
  )
  ON CONFLICT (id) DO NOTHING;

  INSERT INTO public.user_roles (user_id, role)
  VALUES (NEW.id, 'member'::public.app_role)
  ON CONFLICT (user_id, role) DO NOTHING;

  RETURN NEW;
END;
$$;