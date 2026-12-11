DROP FUNCTION IF EXISTS auth_internal.request_user_registration(VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT);

CREATE OR REPLACE FUNCTION auth_internal.request_user_registration(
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
    v_admin_role_id UUID;
    v_username VARCHAR := LOWER(TRIM(p_username));
    v_full_name VARCHAR := CONCAT(TRIM(p_first_name), ' ', TRIM(p_last_name));
BEGIN
    SELECT r.id INTO v_admin_role_id
      FROM public.roles r
     WHERE r.code = 'ADMIN';
    IF v_admin_role_id IS NULL THEN
        RAISE EXCEPTION 'ADMIN_ROLE_NOT_CONFIGURED' USING ERRCODE = '55000';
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
    VALUES (v_tenant_id, v_user_id, v_admin_role_id, 'ACTIVE', true)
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

DO $$
DECLARE
    v_owner_role_id UUID;
    v_admin_role_id UUID;
BEGIN
    SELECT id INTO v_owner_role_id FROM public.roles WHERE code = 'OWNER';
    SELECT id INTO v_admin_role_id FROM public.roles WHERE code = 'ADMIN';
    IF v_owner_role_id IS NULL OR v_admin_role_id IS NULL THEN
        RAISE EXCEPTION 'REQUIRED_USER_ROLES_NOT_CONFIGURED' USING ERRCODE = '55000';
    END IF;

    UPDATE public.tenant_memberships tm
       SET role_id = v_admin_role_id
      FROM public.tenants t
     WHERE tm.tenant_id = t.id
       AND tm.role_id = v_owner_role_id
       AND tm.status = 'ACTIVE'
       AND t.name = 'Datos privados'
       AND t.slug = 'user-' || REPLACE(tm.user_id::text, '-', '')
       AND NOT EXISTS (
           SELECT 1
             FROM public.tenant_memberships other_membership
            WHERE other_membership.user_id = tm.user_id
              AND other_membership.tenant_id <> tm.tenant_id
              AND other_membership.status = 'ACTIVE'
              AND other_membership.role_id = v_owner_role_id
       );
END;
$$;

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
    v_tenant_id UUID;
    v_user_id UUID;
    v_role_id UUID;
    v_username VARCHAR := LOWER(TRIM(p_username));
    v_full_name VARCHAR := CONCAT(TRIM(p_first_name), ' ', TRIM(p_last_name));
BEGIN
    IF auth_internal.verified_role_code() IS DISTINCT FROM 'OWNER' THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;

    v_tenant_id := auth_internal.verified_tenant_id();
    IF v_tenant_id IS NULL THEN
        RAISE EXCEPTION 'TENANT_CONTEXT_REQUIRED' USING ERRCODE = '42501';
    END IF;

    SELECT id INTO v_role_id FROM public.roles WHERE code = 'ADMIN';
    IF v_role_id IS NULL THEN
        RAISE EXCEPTION 'ADMIN_ROLE_NOT_CONFIGURED' USING ERRCODE = '55000';
    END IF;

    INSERT INTO public.users (email, username, full_name, password_hash, status)
    VALUES (v_username || '@local.ar', v_username, v_full_name, p_password_hash, 'ACTIVE')
    RETURNING id INTO v_user_id;

    INSERT INTO public.tenant_memberships (tenant_id, user_id, role_id, invited_by, status, is_default)
    VALUES (v_tenant_id, v_user_id, v_role_id, auth_internal.verified_user_id(), 'ACTIVE', true);

    RETURN QUERY SELECT v_user_id, v_username, v_full_name, v_tenant_id;
EXCEPTION
    WHEN unique_violation THEN
        RAISE EXCEPTION 'USERNAME_ALREADY_EXISTS' USING ERRCODE = '23505';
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
DECLARE
    v_tenant_id UUID := auth_internal.verified_tenant_id();
BEGIN
    IF auth_internal.verified_role_code() IS DISTINCT FROM 'OWNER' OR v_tenant_id IS NULL THEN
        RAISE EXCEPTION 'FORBIDDEN_USER_MANAGEMENT' USING ERRCODE = '42501';
    END IF;

    RETURN QUERY
    SELECT u.id, u.username, u.full_name, u.email,
           CASE WHEN tm.status = 'PENDING' THEN 'PENDING' ELSE u.status END::VARCHAR,
           u.created_at
      FROM public.users u
      JOIN public.tenant_memberships tm ON tm.user_id = u.id
     WHERE tm.tenant_id = v_tenant_id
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
    IF auth_internal.verified_role_code() IS DISTINCT FROM 'OWNER' OR v_tenant_id IS NULL THEN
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
    IF auth_internal.verified_role_code() IS DISTINCT FROM 'OWNER' OR v_tenant_id IS NULL THEN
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

REVOKE ALL ON FUNCTION auth_internal.create_managed_user(VARCHAR, VARCHAR, VARCHAR, TEXT) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_internal.list_managed_users() FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_internal.remove_managed_user(UUID) FROM PUBLIC;
REVOKE ALL ON FUNCTION auth_internal.approve_pending_registration(UUID) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION auth_internal.create_managed_user(VARCHAR, VARCHAR, VARCHAR, TEXT) TO app_tenant_user;
GRANT EXECUTE ON FUNCTION auth_internal.list_managed_users() TO app_tenant_user;
GRANT EXECUTE ON FUNCTION auth_internal.remove_managed_user(UUID) TO app_tenant_user;
GRANT EXECUTE ON FUNCTION auth_internal.approve_pending_registration(UUID) TO app_tenant_user;
REVOKE ALL ON FUNCTION auth_internal.request_user_registration(VARCHAR, VARCHAR, VARCHAR, TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION auth_internal.request_user_registration(VARCHAR, VARCHAR, VARCHAR, TEXT) TO app_tenant_user;
