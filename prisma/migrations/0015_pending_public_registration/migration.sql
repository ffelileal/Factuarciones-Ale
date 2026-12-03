CREATE OR REPLACE FUNCTION auth_internal.list_registration_workspaces()
RETURNS TABLE (name VARCHAR, slug VARCHAR)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
    SELECT t.name, t.slug
    FROM public.tenants t
    WHERE t.status = 'ACTIVE'
    ORDER BY t.name;
$$;

CREATE OR REPLACE FUNCTION auth_internal.request_user_registration(
    p_tenant_slug VARCHAR,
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
    v_tenant_id UUID;
    v_user_id UUID;
    v_membership_id UUID;
    v_admin_role_id UUID;
    v_username VARCHAR := LOWER(TRIM(p_username));
    v_full_name VARCHAR := CONCAT(TRIM(p_first_name), ' ', TRIM(p_last_name));
BEGIN
    SELECT t.id
      INTO v_tenant_id
      FROM public.tenants t
     WHERE t.slug = LOWER(TRIM(p_tenant_slug))
       AND t.status = 'ACTIVE';
    IF v_tenant_id IS NULL THEN
        RAISE EXCEPTION 'WORKSPACE_NOT_FOUND' USING ERRCODE = '22023';
    END IF;

    SELECT r.id
      INTO v_admin_role_id
      FROM public.roles r
     WHERE r.code = 'ADMIN';
    IF v_admin_role_id IS NULL THEN
        RAISE EXCEPTION 'ADMIN_ROLE_NOT_CONFIGURED' USING ERRCODE = '55000';
    END IF;

    INSERT INTO public.users (email, username, full_name, password_hash, status)
    VALUES (v_username || '@local.ar', v_username, v_full_name, p_password_hash, 'ACTIVE')
    RETURNING id INTO v_user_id;

    INSERT INTO public.tenant_memberships (
        tenant_id, user_id, role_id, status, is_default
    )
    VALUES (v_tenant_id, v_user_id, v_admin_role_id, 'PENDING', true)
    RETURNING id INTO v_membership_id;

    INSERT INTO public.audit_logs (
        tenant_id, user_id, action, module, target_table, target_id, outcome, new_values
    )
    VALUES (
        v_tenant_id, v_user_id, 'USER_REGISTRATION_REQUESTED', 'AUTH',
        'tenant_memberships', v_membership_id, 'SUCCESS',
        jsonb_build_object('username', v_username)
    );

    RETURN QUERY SELECT v_user_id, v_tenant_id, v_membership_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'USERNAME_ALREADY_EXISTS' USING ERRCODE = '23505';
END;
$$;

CREATE OR REPLACE FUNCTION auth_internal.approve_pending_registration(p_user_id UUID)
RETURNS TABLE (approved_user_id UUID, membership_status VARCHAR)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, auth_internal
AS $$
DECLARE
    v_tenant_id UUID := auth_internal.verified_tenant_id();
    v_owner_id UUID := auth_internal.verified_user_id();
    v_membership_id UUID;
    v_role_code VARCHAR;
BEGIN
    IF auth_internal.verified_role_code() <> 'OWNER' OR v_tenant_id IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;

    SELECT tm.id, r.code
      INTO v_membership_id, v_role_code
      FROM public.tenant_memberships tm
      JOIN public.roles r ON r.id = tm.role_id
     WHERE tm.user_id = p_user_id
       AND tm.tenant_id = v_tenant_id
       AND tm.status = 'PENDING';
    IF v_membership_id IS NULL OR v_role_code <> 'ADMIN' THEN
        RAISE EXCEPTION 'PENDING_USER_NOT_FOUND' USING ERRCODE = '22023';
    END IF;

    UPDATE public.tenant_memberships
       SET status = 'ACTIVE', invited_by = v_owner_id
     WHERE id = v_membership_id;

    UPDATE public.users
       SET status = 'ACTIVE', updated_at = now()
     WHERE id = p_user_id;

    UPDATE public.sessions
       SET active_tenant_id = v_tenant_id, membership_id = v_membership_id
     WHERE user_id = p_user_id
       AND active_tenant_id IS NULL
       AND membership_id IS NULL
       AND revoked_at IS NULL
       AND expires_at > now();

    INSERT INTO public.audit_logs (
        tenant_id, user_id, action, module, target_table, target_id, outcome, new_values
    )
    VALUES (
        v_tenant_id, v_owner_id, 'USER_REGISTRATION_APPROVED', 'AUTH',
        'tenant_memberships', v_membership_id, 'SUCCESS',
        jsonb_build_object('approvedUserId', p_user_id)
    );

    RETURN QUERY SELECT p_user_id, 'ACTIVE'::VARCHAR;
END;
$$;

REVOKE ALL ON FUNCTION auth_internal.list_registration_workspaces() FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_internal.request_user_registration(VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_internal.approve_pending_registration(UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION auth_internal.list_registration_workspaces() TO app_tenant_user;
GRANT EXECUTE ON FUNCTION auth_internal.request_user_registration(VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT)
    TO app_tenant_user;
GRANT EXECUTE ON FUNCTION auth_internal.approve_pending_registration(UUID) TO app_tenant_user;
