# From design to implementation

Read the [topic notes](notes.md) first. Use the user's current request to select the scope below. Keep confirmed intent separate from repository facts and implementation proposals.

## Connect only

1. Resolve each named project through root REGISTRY.md. Read its centrally managed AGENTS.md and follow §7-2. If missing or unverified, report the exact gap, keep that mapping blocked where required and route setup or carry-in to metaskill when requested. Never guess a remote, create a project or change the registry merely to connect.
2. Inspect each available repository read-only. Check the current base under §5, project docs, interfaces, relevant source and tests. Cite the revision and paths. Mark stale or unavailable evidence unverified. Follow §3 for external output. Don't move one project's private details into another.
3. Save a separate local `repos/<safe-project-id>.md` under the topic using the notes path safeguards. Record the exact registry name, an unambiguous safe file ID, design revision, inspected revision, scope, shared contracts, dependencies and gaps. Never overwrite a different project's map. No product writes, worktrees, issues or pushes for connection alone.
4. Map every active confirmed decision to a proposed requirement and observable check, a conflict, or an explicit out-of-scope reason per project. Flag missing ownership across repositories. Keep unconfirmed ideas in questions. Explain the most consequential mismatch and alternatives without silently changing a decision.

Example of a local map before spec numbering:

| Decision | Repository evidence | Proposed check | Status |
|---|---|---|---|
| D01 Read saved notes offline | Example: reader requires online sign-in on every open | Open a saved note in airplane mode | Conflict. Decide how offline access should work. |

## Spec only

Refresh affected maps when the design or repository changes. For an explicit spec request, use doc-writer and diagram, following project language, routing, branch and write rules. Without a writable target keep a local draft and name the missing target. Carry unresolved conflicts as open questions. No implementation for this request.

Include enough context in each project spec to stand alone without the local folder. Include confirmed rationale, non-goals, constraints, failure cases, interface ownership and testable criteria. Use a local trace table to connect the actual IDs. Example after resolving the conflict:

| Decision | Requirement | Criterion | Task | Verification |
|---|---|---|---|---|
| D01 | R1 Read locally saved notes | C1 Previously authorized user can open a saved note offline | Reader offline path | Offline read test, pending |

## Build

A clear implementation request exits discussion. Pass the current scope, evidence, decisions, maps and open questions to orchestrate Phase 0-1 for product work (team for related projects), or metaskill for harness changes. Recheck registry, project rules and live revisions. Use the existing spec-first, TDD, review and delivery workflow. Reconcile prior specs before coding. Apply §13-0 to reversible choices and isolate blocked work. Never treat a note as approval for a guarded operation.

During execution update the local map with final spec paths, requirement and criterion IDs, actual tasks, checks and evidence or remaining gaps. Review against the confirmed intent as well as the spec. A change to the agreed goal goes back to the user.
