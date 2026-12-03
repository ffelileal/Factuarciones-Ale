CREATE TABLE public.tenant_backup_artifacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id UUID NOT NULL REFERENCES public.tenants(id) ON DELETE RESTRICT,
    created_by UUID NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
    file_name VARCHAR(255) NOT NULL,
    mime_type VARCHAR(100) NOT NULL,
    content BYTEA NOT NULL,
    size_bytes BIGINT NOT NULL CHECK (size_bytes >= 0),
    sha256_hash CHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'COMPLETED'
        CHECK (status IN ('COMPLETED')),
    created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
    CONSTRAINT tenant_backup_artifacts_tenant_id_id_key UNIQUE (tenant_id, id),
    CONSTRAINT tenant_backup_artifacts_content_size_check
        CHECK (size_bytes = octet_length(content))
);

CREATE INDEX idx_tenant_backup_artifacts_tenant_created
    ON public.tenant_backup_artifacts (tenant_id, created_at DESC);

ALTER TABLE public.tenant_backup_artifacts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenant_backup_artifacts FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_backup_artifacts_select
    ON public.tenant_backup_artifacts
    FOR SELECT TO app_tenant_user
    USING (
        tenant_id = auth_internal.verified_tenant_id()
        AND auth_internal.verified_role_code() IN ('OWNER', 'ADMIN', 'LIQUIDATOR')
    );

CREATE POLICY tenant_backup_artifacts_insert
    ON public.tenant_backup_artifacts
    FOR INSERT TO app_tenant_user
    WITH CHECK (
        tenant_id = auth_internal.verified_tenant_id()
        AND created_by = auth_internal.verified_user_id()
        AND auth_internal.verified_role_code() IN ('OWNER', 'ADMIN', 'LIQUIDATOR')
    );

GRANT SELECT, INSERT ON public.tenant_backup_artifacts TO app_tenant_user;
REVOKE UPDATE, DELETE ON public.tenant_backup_artifacts FROM app_tenant_user;
