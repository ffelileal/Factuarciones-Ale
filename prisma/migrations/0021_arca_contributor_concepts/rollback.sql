-- Reversión manual de 0021_arca_contributor_concepts.
-- ATENCIÓN: elimina la configuración de conceptos ARCA importada. Ejecutar sólo si se
-- respaldó previamente (las tablas están incluidas en el respaldo por tenant).
-- No afecta liquidaciones, recibos ni exportaciones ya generadas.
BEGIN;
DROP TABLE IF EXISTS public.arca_concept_assignments;
DROP TABLE IF EXISTS public.arca_contributor_concepts;
DROP FUNCTION IF EXISTS public.validate_arca_assignment_concept();
DELETE FROM public._schema_migrations WHERE migration_name = '0021_arca_contributor_concepts';
COMMIT;
