ALTER TABLE public.users
    ADD COLUMN deleted_at TIMESTAMPTZ NULL;

CREATE INDEX idx_users_not_deleted
    ON public.users (created_at DESC, id)
    WHERE deleted_at IS NULL;
