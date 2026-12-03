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
