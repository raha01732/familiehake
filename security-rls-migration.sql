-- security-rls-migration.sql
-- Aktiviert Row Level Security auf ALLEN Tabellen im Schema "public".
--
-- Warum: Die App greift ausschließlich mit dem Service-Role-Key auf Supabase zu
-- (createAdminClient). Der umgeht RLS und funktioniert unverändert weiter.
-- Ohne Policies sind die Tabellen für die Rollen "anon" und "authenticated"
-- (also alles, was den öffentlichen Anon-Key nutzt) komplett gesperrt.
-- Damit ist die Datenbank auch dann geschützt, wenn der Anon-Key je offenliegt.
--
-- Ausführen: Supabase Dashboard -> SQL Editor -> einfügen -> Run.
-- Ist beliebig oft wiederholbar (idempotent) – z. B. nach neuen Migrationen.

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT schemaname, tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', t.schemaname, t.tablename);
  END LOOP;
END $$;

-- Zusätzlich: anon/authenticated bekommen keine Rechte mehr auf bestehende
-- und künftige Tabellen (Gürtel + Hosenträger).
REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon, authenticated;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES    FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated;

-- Kontrolle (optional): sollte für jede Tabelle rowsecurity = true zeigen.
-- SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname = 'public' ORDER BY 1;
