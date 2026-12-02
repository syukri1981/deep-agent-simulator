# CR-2G — Read-only model context slice

This slice binds a single explicit skill reference to staff chat text inference.
It does not activate the durable graph, add a model tool or change the external
registry. Scratch, memory, context, artifact, toolspace, and sandbox model
operations remain out of scope for this slice.

When `SDLC_VFS_MODEL_CONTEXT_ENABLED=true` and the master, skills-mount and
skill-disclosure gates are on, authenticated staff chatting in their own agent
session can start a message with `/playbook /skills/<slug>/SKILL.md` followed
by a question. The router rechecks assignment and rank. At most 2,000 Unicode
code points are included as untrusted data in the current text inference only.
The application does not save the excerpt as a chat message; the configured
model provider receives it and may reflect it in its response. There is no
advisory excerpt in the governed tool loop, demo mode or visitor-named turns.

Local evidence: typecheck, `git diff --check`, and the targeted VFS suite.
The fixture checks literal gating, staff/thread-owner matching, scope, rank,
assignment and explicit prefix parsing. No live provider call or production
enablement was performed. Security reviewer and second approver: TBD.
