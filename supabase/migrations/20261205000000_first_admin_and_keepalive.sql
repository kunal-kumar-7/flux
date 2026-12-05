-- The first person to sign up becomes the workspace admin; everyone after
-- that starts as an employee and can be promoted by an admin.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (user_id, full_name, username)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data->>'full_name', NEW.raw_user_meta_data->>'username', ''),
    COALESCE(NEW.raw_user_meta_data->>'username', split_part(NEW.email, '@', 1))
  );
  INSERT INTO public.user_roles (user_id, role)
  VALUES (
    NEW.id,
    CASE WHEN EXISTS (SELECT 1 FROM public.user_roles WHERE role = 'admin')
         THEN 'employee'::public.app_role
         ELSE 'admin'::public.app_role END
  );
  RETURN NEW;
END;
$$;

-- Tiny read used by the Vercel cron and GitHub Action so the free Supabase
-- project never pauses for inactivity.
CREATE OR REPLACE FUNCTION public.keepalive()
RETURNS json LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT json_build_object('ok', true, 'employees', (SELECT count(*) FROM public.employees), 'at', now())
$$;
REVOKE ALL ON FUNCTION public.keepalive() FROM public;
GRANT EXECUTE ON FUNCTION public.keepalive() TO anon, authenticated;

-- New Supabase projects no longer expose public tables to the Data API by
-- default. Row-level security still decides which rows each user can touch.
GRANT USAGE ON SCHEMA public TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO anon;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO anon, authenticated;
