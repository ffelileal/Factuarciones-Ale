REVOKE ALL ON FUNCTION auth_internal.register_user_for_tenant(VARCHAR, VARCHAR, VARCHAR, VARCHAR, TEXT)
    FROM PUBLIC, app_tenant_user;
REVOKE ALL ON FUNCTION auth_internal.create_managed_user(VARCHAR, VARCHAR, VARCHAR, TEXT)
    FROM PUBLIC, app_tenant_user;

DROP FUNCTION IF EXISTS auth_internal.create_user_invitation(TEXT, VARCHAR);
DROP FUNCTION IF EXISTS auth_internal.register_user_with_invitation(TEXT, VARCHAR, VARCHAR, VARCHAR, TEXT);
DROP FUNCTION IF EXISTS auth_internal.approve_pending_membership(UUID);
