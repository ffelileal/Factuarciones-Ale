TRUNCATE TABLE public.companies CASCADE;
TRUNCATE TABLE public.documents CASCADE;
TRUNCATE TABLE public.import_staging_batches CASCADE;
TRUNCATE TABLE public.arca_concept_mappings;
TRUNCATE TABLE public.audit_logs;
TRUNCATE TABLE public.tenant_backup_artifacts;

CREATE OR REPLACE FUNCTION auth_internal.can_access_company(
    p_tenant_id UUID,
    p_company_id UUID
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
AS $$
    SELECT EXISTS (
        SELECT 1
        FROM public.companies c
        WHERE c.tenant_id = p_tenant_id
          AND c.id = p_company_id
          AND c.owner_user_id = auth_internal.verified_user_id()
    );
$$;

ALTER POLICY rls_companies_tenant_isolation ON public.companies
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND owner_user_id = auth_internal.verified_user_id()
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND owner_user_id = auth_internal.verified_user_id()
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
            (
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
            (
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
            (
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
            (
                company_id IS NOT NULL
                AND auth_internal.can_access_company(tenant_id, company_id)
            )
            OR (
                company_id IS NULL
                AND uploaded_by = auth_internal.verified_user_id()
            )
        )
    );

ALTER POLICY rls_audit_logs_tenant_isolation ON public.audit_logs
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND user_id = auth_internal.verified_user_id()
    )
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND user_id = auth_internal.verified_user_id()
    );

ALTER POLICY tenant_backup_artifacts_select ON public.tenant_backup_artifacts
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND created_by = auth_internal.verified_user_id()
    );

WITH ranked_memberships AS (
    SELECT tm.id,
           row_number() OVER (
               PARTITION BY tm.user_id
               ORDER BY tm.is_default DESC, tm.created_at, tm.id
           ) AS membership_rank
    FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id AND t.status = 'ACTIVE'
    WHERE tm.status = 'ACTIVE'
)
UPDATE public.tenant_memberships tm
SET is_default = (ranked_memberships.membership_rank = 1)
FROM ranked_memberships
WHERE tm.id = ranked_memberships.id;

WITH default_memberships AS (
    SELECT DISTINCT ON (tm.user_id)
           tm.user_id, tm.id, tm.tenant_id
    FROM public.tenant_memberships tm
    JOIN public.tenants t ON t.id = tm.tenant_id AND t.status = 'ACTIVE'
    WHERE tm.status = 'ACTIVE' AND tm.is_default
    ORDER BY tm.user_id, tm.created_at, tm.id
)
UPDATE public.sessions s
SET active_tenant_id = dm.tenant_id,
    membership_id = dm.id
FROM default_memberships dm
WHERE s.user_id = dm.user_id
  AND s.revoked_at IS NULL
  AND s.expires_at > now()
  AND (s.active_tenant_id IS NULL OR s.membership_id IS NULL);

DROP FUNCTION auth_internal.list_registration_workspaces();
DROP FUNCTION auth_internal.request_user_registration(VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT);
DROP FUNCTION auth_internal.switch_session_tenant(CHAR(64), UUID);

CREATE FUNCTION auth_internal.request_user_registration(
    p_first_name VARCHAR,
    p_last_name VARCHAR,
    p_username VARCHAR,
    p_password_hash TEXT
)
RETURNS TABLE (user_id UUID, tenant_id UUID, membership_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
DECLARE
    v_user_id UUID;
    v_tenant_id UUID;
    v_membership_id UUID;
    v_owner_role_id UUID;
    v_username VARCHAR := LOWER(TRIM(p_username));
    v_full_name VARCHAR := CONCAT(TRIM(p_first_name), ' ', TRIM(p_last_name));
BEGIN
    SELECT r.id INTO v_owner_role_id
    FROM public.roles r
    WHERE r.code = 'OWNER';
    IF v_owner_role_id IS NULL THEN
        RAISE EXCEPTION 'OWNER_ROLE_NOT_CONFIGURED' USING ERRCODE = '55000';
    END IF;

    INSERT INTO public.users (email, username, full_name, password_hash, status)
    VALUES (v_username || '@local.ar', v_username, v_full_name, p_password_hash, 'ACTIVE')
    RETURNING id INTO v_user_id;

    INSERT INTO public.tenants (name, slug)
    VALUES ('Datos privados', 'user-' || REPLACE(v_user_id::text, '-', ''))
    RETURNING id INTO v_tenant_id;

    INSERT INTO public.tenant_memberships (
        tenant_id, user_id, role_id, status, is_default
    )
    VALUES (v_tenant_id, v_user_id, v_owner_role_id, 'ACTIVE', true)
    RETURNING id INTO v_membership_id;

    INSERT INTO public.audit_logs (
        tenant_id, user_id, action, module, target_table, target_id, outcome, new_values
    )
    VALUES (
        v_tenant_id, v_user_id, 'USER_REGISTRATION_COMPLETED', 'AUTH',
        'tenant_memberships', v_membership_id, 'SUCCESS',
        jsonb_build_object('username', v_username)
    );

    RETURN QUERY SELECT v_user_id, v_tenant_id, v_membership_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'USERNAME_ALREADY_EXISTS' USING ERRCODE = '23505';
END;
$$;

REVOKE ALL ON FUNCTION auth_internal.request_user_registration(VARCHAR, VARCHAR, VARCHAR, TEXT)
    FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.request_user_registration(VARCHAR, VARCHAR, VARCHAR, TEXT)
    TO app_tenant_user;
