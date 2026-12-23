-- 0021 — Catálogo de conceptos del contribuyente (ARCA LSD) y asignación de conceptos internos.
--
-- Migración aditiva y no destructiva:
--   * No modifica ni elimina tablas existentes (arca_concept_mappings queda intacta como legado).
--   * Reversión: ver rollback.sql en esta misma carpeta.
--
-- arca_contributor_concepts: copia fiel del archivo "Conceptos_Contribuyente_<CUIT>_*.txt"
--   descargado de ARCA, aislada por tenant + empresa (CUIT). El código del contribuyente
--   (employer_concept_code) y el código AFIP (arca_official_code) se guardan en columnas
--   separadas; nunca se sobrescriben entre sí.
-- arca_concept_assignments: vínculo explícito concepto interno de AR-PAYROLL -> concepto del
--   contribuyente, por empresa. Sin asignación no se puede exportar el LSD.

CREATE TABLE public.arca_contributor_concepts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    company_id UUID NOT NULL,
    contributor_cuit CHAR(11) NOT NULL,
    employer_concept_code VARCHAR(10) NOT NULL,
    employer_description VARCHAR(250) NOT NULL,
    arca_official_code CHAR(6) NOT NULL,
    arca_description VARCHAR(250) NOT NULL,
    is_repeatable BOOLEAN NOT NULL,
    aportes_sipa BOOLEAN NOT NULL,
    contribuciones_sipa BOOLEAN NOT NULL,
    aportes_inssjyp BOOLEAN NOT NULL,
    contribuciones_inssjyp BOOLEAN NOT NULL,
    aportes_obra_social BOOLEAN NOT NULL,
    contribuciones_obra_social BOOLEAN NOT NULL,
    aportes_fsr BOOLEAN NOT NULL,
    contribuciones_fsr BOOLEAN NOT NULL,
    aportes_renatea BOOLEAN NOT NULL,
    contribuciones_renatea BOOLEAN NOT NULL,
    contribuciones_aaff BOOLEAN NOT NULL,
    contribuciones_fne BOOLEAN NOT NULL,
    contribuciones_lrt BOOLEAN NOT NULL,
    aportes_diferenciales BOOLEAN NOT NULL,
    aportes_especiales BOOLEAN NOT NULL,
    is_enabled BOOLEAN NOT NULL DEFAULT true,
    source_file_name VARCHAR(255) NOT NULL,
    source_sha256 CHAR(64) NOT NULL,
    source_line_number INT NOT NULL,
    imported_by UUID NOT NULL,
    imported_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    disabled_at TIMESTAMPTZ NULL,
    CONSTRAINT uq_acc_tenant_id UNIQUE (tenant_id, id),
    CONSTRAINT uq_acc_tenant_company_id UNIQUE (tenant_id, company_id, id),
    CONSTRAINT uq_acc_company_employer_code UNIQUE (tenant_id, company_id, employer_concept_code),
    CONSTRAINT chk_acc_contributor_cuit CHECK (contributor_cuit ~ '^[0-9]{11}$'),
    CONSTRAINT chk_acc_arca_code CHECK (arca_official_code ~ '^[0-9]{6}$'),
    CONSTRAINT chk_acc_employer_code CHECK (
        employer_concept_code ~ '^[!-~]([ -~]*[!-~])?$'
    ),
    CONSTRAINT chk_acc_disabled CHECK ((is_enabled AND disabled_at IS NULL) OR (NOT is_enabled AND disabled_at IS NOT NULL)),
    CONSTRAINT fk_acc_company_same_tenant FOREIGN KEY (tenant_id, company_id)
        REFERENCES public.companies (tenant_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_acc_imported_by FOREIGN KEY (imported_by) REFERENCES public.users (id) ON DELETE RESTRICT
);
CREATE INDEX idx_acc_tenant_company ON public.arca_contributor_concepts (tenant_id, company_id, employer_concept_code);

CREATE TABLE public.arca_concept_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL,
    company_id UUID NOT NULL,
    concept_id UUID NOT NULL,
    contributor_concept_id UUID NOT NULL,
    assigned_by UUID NOT NULL,
    assigned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_aca_tenant_id UNIQUE (tenant_id, id),
    CONSTRAINT uq_aca_company_concept UNIQUE (tenant_id, company_id, concept_id),
    CONSTRAINT fk_aca_company_same_tenant FOREIGN KEY (tenant_id, company_id)
        REFERENCES public.companies (tenant_id, id) ON DELETE RESTRICT,
    -- Garantiza que el concepto del contribuyente pertenezca a la MISMA empresa y tenant.
    CONSTRAINT fk_aca_contributor_same_company FOREIGN KEY (tenant_id, company_id, contributor_concept_id)
        REFERENCES public.arca_contributor_concepts (tenant_id, company_id, id) ON DELETE RESTRICT,
    CONSTRAINT fk_aca_concept FOREIGN KEY (concept_id) REFERENCES public.payroll_concepts (id) ON DELETE RESTRICT,
    CONSTRAINT fk_aca_assigned_by FOREIGN KEY (assigned_by) REFERENCES public.users (id) ON DELETE RESTRICT
);
CREATE INDEX idx_aca_tenant_company ON public.arca_concept_assignments (tenant_id, company_id);

-- El concepto interno debe ser global (tenant_id NULL) o del mismo tenant.
CREATE OR REPLACE FUNCTION public.validate_arca_assignment_concept()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
    v_ref_tenant UUID;
    v_found BOOLEAN;
BEGIN
    SELECT tenant_id, true INTO v_ref_tenant, v_found
    FROM public.payroll_concepts WHERE id = NEW.concept_id;
    IF v_found IS NULL THEN
        RAISE EXCEPTION 'ARCA_ASSIGNMENT_CONCEPT_NOT_FOUND: El concepto (%) no existe.', NEW.concept_id
            USING ERRCODE = '23503';
    END IF;
    IF v_ref_tenant IS NOT NULL AND v_ref_tenant <> NEW.tenant_id THEN
        RAISE EXCEPTION 'HYBRID_CATALOG_TENANT_MISMATCH: El concepto (%) pertenece a otro tenant.', NEW.concept_id
            USING ERRCODE = '23503';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_arca_assignment_concept
    BEFORE INSERT OR UPDATE ON public.arca_concept_assignments
    FOR EACH ROW EXECUTE FUNCTION public.validate_arca_assignment_concept();

-- RLS: mismo criterio que arca_concept_mappings (tenant verificado + acceso a la empresa).
ALTER TABLE public.arca_contributor_concepts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.arca_contributor_concepts FORCE ROW LEVEL SECURITY;
ALTER TABLE public.arca_concept_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.arca_concept_assignments FORCE ROW LEVEL SECURITY;

CREATE POLICY rls_arca_contributor_concepts_tenant_isolation
    ON public.arca_contributor_concepts
    FOR ALL TO app_tenant_user
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND auth_internal.can_access_company(tenant_id, company_id)
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND auth_internal.can_access_company(tenant_id, company_id)
    );

CREATE POLICY rls_arca_concept_assignments_tenant_isolation
    ON public.arca_concept_assignments
    FOR ALL TO app_tenant_user
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND auth_internal.can_access_company(tenant_id, company_id)
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND auth_internal.can_access_company(tenant_id, company_id)
    );

-- Los conceptos del contribuyente no se borran (se deshabilitan); las asignaciones sí pueden quitarse.
GRANT SELECT, INSERT, UPDATE ON public.arca_contributor_concepts TO app_tenant_user;
REVOKE DELETE ON public.arca_contributor_concepts FROM app_tenant_user;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.arca_concept_assignments TO app_tenant_user;
