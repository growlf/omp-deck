-- 005-plan-flows.sql
--
-- T-150: plan-flow orchestrator (options → consensus → approved → executing → done/rejected).
-- A plan flow is a durable, validated execution/checkpoint surface for the
-- "review → collate → consensus → pair-execution" flow the deck hosts,
-- alongside PlanApproval. The orchestrator does NOT spawn LLM calls; the
-- actual subagents run in the agent layer (SDK / operator) and submit
-- validated phase outputs through the REST API. Submissions are validated
-- on write; the state machine enforces the wave caps (3 reviewers + 1
-- optional domain lens, 3 consensus, exactly 1 work + 1 watcher).

CREATE TABLE IF NOT EXISTS plan_flows (
    id             TEXT PRIMARY KEY,
    title          TEXT NOT NULL,
    base_prompt    TEXT NOT NULL DEFAULT '',
    status         TEXT NOT NULL DEFAULT 'options'
                   CHECK (status IN ('options','consensus','awaiting-approval','approved','executing','done','rejected')),
    majority_option TEXT,
    option_count   INTEGER NOT NULL DEFAULT 0,
    work_owner     TEXT,
    watcher_owner  TEXT,
    rejection_reason TEXT,
    created_at     TEXT NOT NULL,
    updated_at     TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plan_flows_created
    ON plan_flows(created_at DESC);

CREATE TABLE IF NOT EXISTS plan_flow_submissions (
    id            TEXT PRIMARY KEY,
    flow_id       TEXT NOT NULL REFERENCES plan_flows(id) ON DELETE CASCADE,
    phase         TEXT NOT NULL CHECK (phase IN ('review','consensus')),
    lens          TEXT NOT NULL,
    output_json   TEXT NOT NULL,
    created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plan_flow_submissions_flow
    ON plan_flow_submissions(flow_id, phase, created_at);

CREATE TABLE IF NOT EXISTS plan_flow_checkpoints (
    id            TEXT PRIMARY KEY,
    flow_id       TEXT NOT NULL REFERENCES plan_flows(id) ON DELETE CASCADE,
    by            TEXT NOT NULL CHECK (by IN ('work','watcher')),
    kind          TEXT NOT NULL CHECK (kind IN ('on-track','documented','tests-written','tests-run','guide')),
    detail        TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plan_flow_checkpoints_flow
    ON plan_flow_checkpoints(flow_id, created_at);
