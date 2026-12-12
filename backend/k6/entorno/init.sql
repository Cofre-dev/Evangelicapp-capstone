-- Lo que Supabase trae de fábrica y las migraciones del proyecto dan por hecho.
CREATE ROLE anon NOLOGIN;
CREATE ROLE authenticated NOLOGIN;

-- Mismo rol que en producción: sin superusuario ni BYPASSRLS, por lo que las
-- políticas RLS multi-tenant se aplican de verdad durante la prueba.
CREATE ROLE app_runtime LOGIN PASSWORD 'k6local' NOSUPERUSER NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_runtime;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO app_runtime;

CREATE SCHEMA realtime;
CREATE TABLE realtime.messages (id bigserial PRIMARY KEY, topic text, extension text);
CREATE FUNCTION realtime.topic() RETURNS text LANGUAGE sql STABLE
  AS $$ SELECT current_setting('realtime.topic', true) $$;

CREATE DATABASE auth_k6;
\c auth_k6
CREATE SCHEMA auth;
