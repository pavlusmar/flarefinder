-- Append-only analyst outputs. A queue redelivery can reuse the exact response.
CREATE TABLE IF NOT EXISTS analyst_checkpoints (
  run_id TEXT NOT NULL REFERENCES analysis_runs(run_id) ON DELETE CASCADE,
  step INTEGER NOT NULL,
  evidence_hash TEXT NOT NULL,
  response TEXT NOT NULL,
  usage TEXT NOT NULL,
  PRIMARY KEY(run_id,step)
);
CREATE TABLE IF NOT EXISTS evaluation_checkpoints (
  run_id TEXT NOT NULL REFERENCES analysis_runs(run_id) ON DELETE CASCADE,
  step INTEGER NOT NULL,
  version INTEGER NOT NULL,
  evidence_hash TEXT NOT NULL,
  evaluation TEXT NOT NULL,
  diagnostics TEXT NOT NULL,
  PRIMARY KEY(run_id,step)
);
CREATE TABLE IF NOT EXISTS inference_pause (
  id INTEGER PRIMARY KEY CHECK(id=1),
  until_utc TEXT NOT NULL
);
