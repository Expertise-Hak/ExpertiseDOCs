-- A cycle is the submission reviewed by this assignment. Keep legacy rows
-- with no recoverable commission unnumbered rather than inventing a version.
ALTER TABLE form_assignments ADD COLUMN submission_version integer;

UPDATE form_assignments a SET submission_version = (
    SELECT max(c.submission_version) FROM form_commissions c
    WHERE c.form_id = a.form_id AND
          (a.status IN ('active', 'completed') OR c.created_at <= a.assigned_at)
);

ALTER TABLE form_assignments ADD CONSTRAINT assignment_commission
    FOREIGN KEY (form_id, submission_version)
    REFERENCES form_commissions(form_id, submission_version);

CREATE INDEX assignments_by_submission
    ON form_assignments(form_id, submission_version, status);
CREATE UNIQUE INDEX one_active_assignment_per_expert
    ON form_assignments(form_id, expert_id) WHERE status = 'active';
