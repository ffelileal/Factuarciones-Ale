ALTER TABLE public.companies
    ADD COLUMN owner_user_id UUID;

DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM public.companies c
        WHERE NOT EXISTS (
            SELECT 1
            FROM public.tenant_memberships tm
            JOIN public.roles r ON r.id = tm.role_id
            WHERE tm.tenant_id = c.tenant_id
              AND tm.status = 'ACTIVE'
              AND r.code = 'OWNER'
        )
    ) THEN
        RAISE EXCEPTION 'USER_DATA_ISOLATION_REQUIRES_ACTIVE_TENANT_OWNER';
    END IF;
END;
$$;

UPDATE public.companies c
SET owner_user_id = (
    SELECT tm.user_id
    FROM public.tenant_memberships tm
    JOIN public.roles r ON r.id = tm.role_id
    WHERE tm.tenant_id = c.tenant_id
      AND tm.status = 'ACTIVE'
      AND r.code = 'OWNER'
    ORDER BY tm.is_default DESC, tm.created_at ASC, tm.id ASC
    LIMIT 1
);

ALTER TABLE public.companies
    ALTER COLUMN owner_user_id SET NOT NULL,
    ADD CONSTRAINT fk_companies_owner_user
        FOREIGN KEY (owner_user_id) REFERENCES public.users (id) ON DELETE RESTRICT;

ALTER TABLE public.companies
    DROP CONSTRAINT uq_companies_tenant_cuit,
    ADD CONSTRAINT uq_companies_tenant_owner_cuit
        UNIQUE (tenant_id, owner_user_id, cuit);

CREATE INDEX idx_companies_tenant_owner
    ON public.companies (tenant_id, owner_user_id);

CREATE OR REPLACE FUNCTION auth_internal.can_access_company(
    p_tenant_id UUID,
    p_company_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT auth_internal.verified_role_code() = 'OWNER'
        OR EXISTS (
            SELECT 1
            FROM public.companies c
            WHERE c.tenant_id = p_tenant_id
              AND c.id = p_company_id
              AND c.owner_user_id = auth_internal.verified_user_id()
        );
$$;

REVOKE ALL ON FUNCTION auth_internal.can_access_company(UUID, UUID) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.can_access_company(UUID, UUID) TO app_tenant_user;

ALTER POLICY rls_companies_tenant_isolation ON public.companies
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            auth_internal.verified_role_code() = 'OWNER'
            OR owner_user_id = auth_internal.verified_user_id()
        )
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            auth_internal.verified_role_code() = 'OWNER'
            OR owner_user_id = auth_internal.verified_user_id()
        )
    );

DO $$
DECLARE
    v_table TEXT;
BEGIN
    FOREACH v_table IN ARRAY ARRAY[
        'company_versions',
        'company_branches',
        'company_agreements',
        'employees',
        'employee_versions',
        'employee_family_members',
        'employee_employment_history',
        'employee_leaves',
        'employee_custom_parameters',
        'payroll_periods',
        'payroll_novelties',
        'payrolls',
        'payslips',
        'payslip_versions',
        'arca_exports'
    ]
    LOOP
        EXECUTE format(
            'ALTER POLICY rls_%I_tenant_isolation ON public.%I
             USING (
                 tenant_id = auth_internal.verified_tenant_id()
                 AND auth_internal.can_access_company(tenant_id, company_id)
             )
             WITH CHECK (
                 tenant_id = auth_internal.verified_tenant_id()
                 AND auth_internal.can_access_company(tenant_id, company_id)
             )',
            v_table, v_table
        );
    END LOOP;
END;
$$;

ALTER POLICY rls_documents_tenant_isolation ON public.documents
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            auth_internal.verified_role_code() = 'OWNER'
            OR (
                company_id IS NOT NULL
                AND auth_internal.can_access_company(tenant_id, company_id)
            )
            OR (
                company_id IS NULL
                AND uploaded_by = auth_internal.verified_user_id()
            )
        )
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            auth_internal.verified_role_code() = 'OWNER'
            OR (
                company_id IS NOT NULL
                AND auth_internal.can_access_company(tenant_id, company_id)
            )
            OR (
                company_id IS NULL
                AND uploaded_by = auth_internal.verified_user_id()
            )
        )
    );

ALTER POLICY rls_import_staging_batches_tenant_isolation ON public.import_staging_batches
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            auth_internal.verified_role_code() = 'OWNER'
            OR (
                company_id IS NOT NULL
                AND auth_internal.can_access_company(tenant_id, company_id)
            )
            OR (
                company_id IS NULL
                AND uploaded_by = auth_internal.verified_user_id()
            )
        )
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            auth_internal.verified_role_code() = 'OWNER'
            OR (
                company_id IS NOT NULL
                AND auth_internal.can_access_company(tenant_id, company_id)
            )
            OR (
                company_id IS NULL
                AND uploaded_by = auth_internal.verified_user_id()
            )
        )
    );

ALTER POLICY rls_import_staging_rows_tenant_isolation ON public.import_staging_rows
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND EXISTS (
            SELECT 1
            FROM public.import_staging_batches b
            WHERE b.tenant_id = import_staging_rows.tenant_id
              AND b.id = import_staging_rows.batch_id
        )
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND EXISTS (
            SELECT 1
            FROM public.import_staging_batches b
            WHERE b.tenant_id = import_staging_rows.tenant_id
              AND b.id = import_staging_rows.batch_id
        )
    );

DO $$
DECLARE
    v_table TEXT;
BEGIN
    FOREACH v_table IN ARRAY ARRAY[
        'payroll_items',
        'payroll_deductions',
        'employer_contributions'
    ]
    LOOP
        EXECUTE format(
            'ALTER POLICY rls_%I_tenant_isolation ON public.%I
             USING (
                 tenant_id = auth_internal.verified_tenant_id()
                 AND EXISTS (
                     SELECT 1
                     FROM public.payslip_versions pv
                     WHERE pv.tenant_id = %I.tenant_id
                       AND pv.id = %I.payslip_version_id
                 )
             )
             WITH CHECK (
                 tenant_id = auth_internal.verified_tenant_id()
                 AND EXISTS (
                     SELECT 1
                     FROM public.payslip_versions pv
                     WHERE pv.tenant_id = %I.tenant_id
                       AND pv.id = %I.payslip_version_id
                 )
             )',
            v_table, v_table, v_table, v_table, v_table, v_table
        );
    END LOOP;
END;
$$;

ALTER POLICY rls_arca_concept_mappings_tenant_isolation ON public.arca_concept_mappings
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            company_id IS NULL
            OR auth_internal.can_access_company(tenant_id, company_id)
        )
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            company_id IS NULL
            OR auth_internal.can_access_company(tenant_id, company_id)
        )
    );

ALTER POLICY rls_audit_logs_tenant_isolation ON public.audit_logs
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            auth_internal.verified_role_code() = 'OWNER'
            OR user_id = auth_internal.verified_user_id()
        )
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND (
            auth_internal.verified_role_code() = 'OWNER'
            OR user_id = auth_internal.verified_user_id()
        )
    );

ALTER POLICY rls_tenant_memberships_select ON public.tenant_memberships
    USING (
        user_id = auth_internal.verified_user_id()
        OR (
            tenant_id = auth_internal.verified_tenant_id()
            AND auth_internal.verified_role_code() = 'OWNER'
        )
    );

ALTER POLICY rls_tenant_memberships_manage ON public.tenant_memberships
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND auth_internal.verified_role_code() = 'OWNER'
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND auth_internal.verified_role_code() = 'OWNER'
    );

ALTER POLICY tenant_backup_artifacts_select ON public.tenant_backup_artifacts
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND auth_internal.verified_role_code() = 'OWNER'
    );

ALTER POLICY tenant_backup_artifacts_insert ON public.tenant_backup_artifacts
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND created_by = auth_internal.verified_user_id()
        AND auth_internal.verified_role_code() = 'OWNER'
    );

GRANT EXECUTE ON FUNCTION auth_internal.create_managed_user(VARCHAR, VARCHAR, VARCHAR, TEXT)
    TO app_tenant_user;
