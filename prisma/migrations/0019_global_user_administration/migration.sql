ALTER TABLE public.users
    ADD COLUMN must_change_password BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE auth_internal.global_admin_allowlist (
    email VARCHAR(255) PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_global_admin_email_normalized CHECK (email = LOWER(TRIM(email)))
);

INSERT INTO auth_internal.global_admin_allowlist (email)
VALUES ('felileal.dev@gmail.com')
ON CONFLICT (email) DO NOTHING;

REVOKE ALL ON TABLE auth_internal.global_admin_allowlist FROM PUBLIC, app_tenant_user;

CREATE OR REPLACE FUNCTION auth_internal.is_global_admin()
RETURNS BOOLEAN
LANGUAGE SQL
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
    SELECT EXISTS (
        SELECT 1
          FROM public.users u
          JOIN auth_internal.global_admin_allowlist allowlist
            ON allowlist.email = LOWER(u.email)
         WHERE u.id = auth_internal.verified_user_id()
           AND u.status = 'ACTIVE'
    );
$$;

REVOKE ALL ON FUNCTION auth_internal.is_global_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.is_global_admin() TO app_tenant_user;

ALTER POLICY rls_tenant_memberships_select ON public.tenant_memberships
    USING (
        user_id = auth_internal.verified_user_id()
        OR auth_internal.is_global_admin()
    );

ALTER POLICY rls_tenant_memberships_manage ON public.tenant_memberships
    USING (auth_internal.is_global_admin())
    WITH CHECK (auth_internal.is_global_admin());

CREATE TABLE public.global_admin_audit_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    actor_user_id UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    target_user_id UUID NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    action VARCHAR(80) NOT NULL,
    outcome VARCHAR(20) NOT NULL,
    metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
    ip_address VARCHAR(45) NULL,
    user_agent TEXT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_global_admin_audit_outcome
        CHECK (outcome IN ('SUCCESS', 'DENIED', 'VALIDATION_ERROR'))
);

CREATE INDEX idx_global_admin_audit_created
    ON public.global_admin_audit_logs (created_at DESC);
CREATE INDEX idx_global_admin_audit_target
    ON public.global_admin_audit_logs (target_user_id, created_at DESC);

ALTER TABLE public.global_admin_audit_logs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.global_admin_audit_logs FROM PUBLIC, app_tenant_user;

CREATE OR REPLACE FUNCTION auth_internal.create_managed_user(
    p_first_name VARCHAR,
    p_last_name VARCHAR,
    p_username VARCHAR,
    p_password_hash TEXT
)
RETURNS TABLE (user_id UUID, username VARCHAR, full_name VARCHAR, tenant_id UUID)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
DECLARE
    v_user_id UUID;
    v_tenant_id UUID;
    v_username VARCHAR := LOWER(TRIM(p_username));
    v_full_name VARCHAR := CONCAT(TRIM(p_first_name), ' ', TRIM(p_last_name));
BEGIN
    IF NOT auth_internal.is_global_admin() THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;

    SELECT registration.user_id, registration.tenant_id
      INTO v_user_id, v_tenant_id
      FROM auth_internal.request_user_registration(
        p_first_name, p_last_name, p_username, p_password_hash
      ) AS registration;

    INSERT INTO public.global_admin_audit_logs
        (actor_user_id, target_user_id, action, outcome, metadata)
    VALUES (
        auth_internal.verified_user_id(), v_user_id, 'GLOBAL_USER_CREATE', 'SUCCESS',
        jsonb_build_object('username', v_username, 'tenantId', v_tenant_id)
    );

    RETURN QUERY SELECT v_user_id, v_username, v_full_name, v_tenant_id;
END;
$$;

CREATE OR REPLACE FUNCTION auth_internal.list_managed_users()
RETURNS TABLE (
    user_id UUID,
    username VARCHAR,
    full_name VARCHAR,
    email VARCHAR,
    status VARCHAR,
    created_at TIMESTAMPTZ
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
BEGIN
    IF NOT auth_internal.is_global_admin() THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT u.id, u.username, u.full_name, u.email, u.status, u.created_at
      FROM public.users u
     ORDER BY u.created_at DESC, u.id;
END;
$$;

CREATE OR REPLACE FUNCTION auth_internal.remove_managed_user(p_user_id UUID)
RETURNS TABLE (removed_user_id UUID, user_status VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
DECLARE
    v_admin_id UUID := auth_internal.verified_user_id();
    v_status VARCHAR;
BEGIN
    IF NOT auth_internal.is_global_admin() THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;
    IF p_user_id = v_admin_id THEN
        RAISE EXCEPTION 'CANNOT_REMOVE_GLOBAL_ADMIN' USING ERRCODE = '42501';
    END IF;

    UPDATE public.users
       SET status = 'SUSPENDED', failed_login_attempts = 0, locked_until = NULL, updated_at = now()
     WHERE id = p_user_id
     RETURNING status INTO v_status;
    IF v_status IS NULL THEN
        RAISE EXCEPTION 'USER_NOT_FOUND' USING ERRCODE = '22023';
    END IF;

    UPDATE public.sessions
       SET revoked_at = COALESCE(revoked_at, now()), revoked_reason = 'GLOBAL_ADMIN_DEACTIVATED'
     WHERE user_id = p_user_id AND revoked_at IS NULL;

    INSERT INTO public.global_admin_audit_logs
        (actor_user_id, target_user_id, action, outcome, metadata)
    VALUES (
        v_admin_id, p_user_id, 'GLOBAL_USER_STATUS_CHANGE', 'SUCCESS',
        jsonb_build_object('status', v_status)
    );

    RETURN QUERY SELECT p_user_id, v_status;
END;
$$;

CREATE OR REPLACE FUNCTION auth_internal.approve_pending_registration(p_user_id UUID)
RETURNS TABLE (approved_user_id UUID, membership_status VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
DECLARE
    v_admin_id UUID := auth_internal.verified_user_id();
    v_membership_id UUID;
    v_tenant_id UUID;
BEGIN
    IF NOT auth_internal.is_global_admin() THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;

    SELECT tm.id, tm.tenant_id
      INTO v_membership_id, v_tenant_id
      FROM public.tenant_memberships tm
      JOIN public.roles r ON r.id = tm.role_id
     WHERE tm.user_id = p_user_id
       AND tm.status = 'PENDING'
       AND r.code = 'ADMIN'
     ORDER BY tm.created_at
     LIMIT 1;
    IF v_membership_id IS NULL THEN
        RAISE EXCEPTION 'PENDING_USER_NOT_FOUND' USING ERRCODE = '22023';
    END IF;

    UPDATE public.tenant_memberships
       SET status = 'ACTIVE'
     WHERE id = v_membership_id;
    UPDATE public.users
       SET status = 'ACTIVE', updated_at = now()
     WHERE id = p_user_id;
    UPDATE public.sessions
       SET active_tenant_id = v_tenant_id, membership_id = v_membership_id
     WHERE user_id = p_user_id
       AND active_tenant_id IS NULL
       AND membership_id IS NULL
       AND revoked_at IS NULL;

    INSERT INTO public.global_admin_audit_logs
        (actor_user_id, target_user_id, action, outcome, metadata)
    VALUES (
        v_admin_id, p_user_id, 'GLOBAL_USER_ACCESS_APPROVED', 'SUCCESS',
        jsonb_build_object('tenantId', v_tenant_id)
    );

    RETURN QUERY SELECT p_user_id, 'ACTIVE'::VARCHAR;
END;
$$;

CREATE OR REPLACE FUNCTION auth_internal.change_own_password(
    p_session_id UUID,
    p_password_hash TEXT
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
DECLARE
    v_user_id UUID := auth_internal.verified_user_id();
    v_tenant_id UUID := auth_internal.verified_tenant_id();
BEGIN
    IF v_user_id IS NULL OR NOT EXISTS (
        SELECT 1 FROM public.sessions
         WHERE id = p_session_id
           AND user_id = v_user_id
           AND revoked_at IS NULL
           AND expires_at > now()
    ) THEN
        RAISE EXCEPTION 'INVALID_PASSWORD_CHANGE_SESSION' USING ERRCODE = '42501';
    END IF;

    UPDATE public.users
       SET password_hash = p_password_hash,
           must_change_password = false,
           failed_login_attempts = 0,
           locked_until = NULL,
           updated_at = now()
     WHERE id = v_user_id AND status = 'ACTIVE';

    UPDATE public.sessions
       SET revoked_at = now(), revoked_reason = 'PASSWORD_CHANGED'
     WHERE user_id = v_user_id
       AND id <> p_session_id
       AND revoked_at IS NULL;

    IF v_tenant_id IS NOT NULL THEN
        INSERT INTO public.audit_logs
            (tenant_id, user_id, action, module, target_table, target_id, outcome)
        VALUES (
            v_tenant_id, v_user_id, 'USER_PASSWORD_CHANGED', 'AUTH',
            'users', v_user_id, 'SUCCESS'
        );
    END IF;
END;
$$;

REVOKE ALL ON FUNCTION auth_internal.change_own_password(UUID, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.change_own_password(UUID, TEXT) TO app_tenant_user;
