ALTER TABLE public.tenant_memberships
    DROP CONSTRAINT chk_tenant_memberships_status;

ALTER TABLE public.tenant_memberships
    ADD CONSTRAINT chk_tenant_memberships_status
    CHECK (status IN ('ACTIVE', 'PENDING', 'REVOKED', 'SUSPENDED'));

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
    IF auth_internal.verified_role_code() <> 'OWNER' THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT u.id, u.username, u.full_name, u.email,
           CASE WHEN tm.status = 'PENDING' THEN 'PENDING' ELSE u.status END::VARCHAR,
           u.created_at
      FROM public.users u
      JOIN public.tenant_memberships tm ON tm.user_id = u.id
     WHERE tm.tenant_id = auth_internal.verified_tenant_id()
       AND tm.status IN ('ACTIVE', 'PENDING')
     ORDER BY CASE WHEN tm.status = 'PENDING' THEN 0 ELSE 1 END, u.full_name ASC;
END;
$$;

CREATE OR REPLACE FUNCTION auth_internal.remove_managed_user(p_user_id UUID)
RETURNS TABLE (removed_user_id UUID, user_status VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
DECLARE
    v_tenant_id UUID := auth_internal.verified_tenant_id();
    v_owner_id UUID := auth_internal.verified_user_id();
    v_role_code VARCHAR;
    v_membership_status VARCHAR;
    v_membership_id UUID;
    v_membership_count INT;
BEGIN
    IF auth_internal.verified_role_code() <> 'OWNER' THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;
    IF p_user_id = v_owner_id THEN
        RAISE EXCEPTION 'CANNOT_REMOVE_SELF' USING ERRCODE = '42501';
    END IF;

    SELECT tm.id, tm.status, r.code
      INTO v_membership_id, v_membership_status, v_role_code
      FROM public.tenant_memberships tm
      JOIN public.roles r ON r.id = tm.role_id
     WHERE tm.user_id = p_user_id
       AND tm.tenant_id = v_tenant_id
       AND tm.status IN ('ACTIVE', 'PENDING');
    IF v_role_code IS NULL THEN
        RAISE EXCEPTION 'USER_NOT_FOUND_IN_WORKSPACE' USING ERRCODE = '22023';
    END IF;
    IF v_role_code = 'OWNER' THEN
        RAISE EXCEPTION 'CANNOT_REMOVE_OWNER' USING ERRCODE = '42501';
    END IF;

    IF v_membership_status = 'PENDING' THEN
        INSERT INTO public.audit_logs (
            tenant_id, user_id, action, module, target_table, target_id, outcome
        )
        VALUES (
            v_tenant_id, v_owner_id, 'USER_REGISTRATION_REJECTED', 'AUTH',
            'tenant_memberships', v_membership_id, 'SUCCESS'
        );
    END IF;

    DELETE FROM public.sessions WHERE user_id = p_user_id;
    DELETE FROM public.tenant_memberships
     WHERE user_id = p_user_id AND tenant_id = v_tenant_id;

    SELECT COUNT(*)::INT INTO v_membership_count
      FROM public.tenant_memberships
     WHERE user_id = p_user_id AND status = 'ACTIVE';
    IF v_membership_count = 0 THEN
        UPDATE public.users SET status = 'SUSPENDED', updated_at = now()
         WHERE id = p_user_id;
    END IF;

    RETURN QUERY
    SELECT p_user_id, u.status
      FROM public.users u
     WHERE u.id = p_user_id;
END;
$$;

REVOKE ALL ON FUNCTION auth_internal.register_user_for_tenant(VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT)
    FROM PUBLIC, app_tenant_user;
REVOKE ALL ON FUNCTION auth_internal.create_managed_user(VARCHAR, VARCHAR, VARCHAR, TEXT)
    FROM PUBLIC, app_tenant_user;
REVOKE ALL ON FUNCTION auth_internal.list_managed_users() FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_internal.remove_managed_user(UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION auth_internal.list_managed_users() TO app_tenant_user;
GRANT EXECUTE ON FUNCTION auth_internal.remove_managed_user(UUID) TO app_tenant_user;
