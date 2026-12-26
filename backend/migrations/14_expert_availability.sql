ALTER TABLE experts ADD COLUMN availability text NOT NULL DEFAULT 'ready'
    CHECK (availability IN ('ready', 'busy', 'business_trip', 'vacation', 'unavailable')),
    ADD COLUMN accepts_urgent boolean NOT NULL DEFAULT false,
    ADD COLUMN reserve_only boolean NOT NULL DEFAULT false,
    ADD CONSTRAINT expert_availability_options CHECK (
        (availability = 'ready' OR NOT (accepts_urgent OR reserve_only))
        AND NOT (accepts_urgent AND reserve_only)
    );
