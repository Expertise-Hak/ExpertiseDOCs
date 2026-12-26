-- Keep deployment defaults until the first explicit administrator override.
ALTER TABLE commission_settings ADD COLUMN configured boolean NOT NULL DEFAULT false;
-- Historical audit rows retain actor IDs after test-account or user removal.
ALTER TABLE audit_logs DROP CONSTRAINT audit_logs_actor_id_fkey;
UPDATE commission_settings c SET configured=true WHERE EXISTS (
    SELECT 1 FROM audit_logs a WHERE a.action='commission_settings_updated'
    AND a.object_type='commission_route' AND a.object_id=c.route
);

-- Only workflow metadata is visible to administration, never the material or comments.
CREATE FUNCTION audit_form_transition() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    INSERT INTO audit_logs(actor_id, action, object_type, object_id, details)
    VALUES (NEW.actor_id, NEW.action, 'form', NEW.form_id::text,
            jsonb_build_object('event_id', NEW.id, 'from_status', NEW.from_status, 'to_status', NEW.to_status));
    RETURN NEW;
END;
$$;
CREATE TRIGGER audit_form_transition AFTER INSERT ON form_events
    FOR EACH ROW WHEN (NEW.action <> 'returned') EXECUTE FUNCTION audit_form_transition();
REVOKE ALL ON FUNCTION audit_form_transition() FROM PUBLIC;
CREATE FUNCTION audit_signed_opinion() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
    INSERT INTO audit_logs(actor_id, action, object_type, object_id, details)
    VALUES (NEW.actor_id, 'opinion_confirmed', 'form', NEW.form_id::text,
            jsonb_build_object('assignment_id', NEW.assignment_id, 'version', NEW.version));
    RETURN NEW;
END;
$$;
CREATE TRIGGER audit_signed_opinion AFTER INSERT ON opinion_records
    FOR EACH ROW WHEN (NEW.confirmed) EXECUTE FUNCTION audit_signed_opinion();
REVOKE ALL ON FUNCTION audit_signed_opinion() FROM PUBLIC;

CREATE TABLE commission_changes (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    form_id bigint NOT NULL, submission_version integer NOT NULL,
    FOREIGN KEY(form_id, submission_version) REFERENCES form_commissions(form_id, submission_version),
    actor_id bigint NOT NULL REFERENCES users(id),
    outgoing bigint REFERENCES experts(id), incoming bigint NOT NULL REFERENCES experts(id),
    reason text NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
);
