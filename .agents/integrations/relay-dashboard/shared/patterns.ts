// Identifier forms checked on both sides of the RPC and before any argv is built (spec R20).
// Agent ids: lowercase UUID, the same form relay-pending.py and session-handoff.py accept.
export const AGENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const REPO = /^(?!-)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
// Task IDs like T4, C5 or T8a (one lowercase suffix letter, as #43 uses); relay-pending.py TASK is the same.
export const TASK = /^[A-Z]+[0-9]+[a-z]?$/;
