ALTER TABLE public._schema_migrations ENABLE ROW LEVEL SECURITY;

REVOKE ALL PRIVILEGES ON TABLE public._schema_migrations
    FROM PUBLIC, anon, authenticated, app_tenant_user, service_role;
