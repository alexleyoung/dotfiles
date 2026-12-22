# Agent working standards

Apply these conventions to all git and forge work.

## Branches
- Always include the ticket key: `<PROJ-KEY>-<short-kebab-description>`, e.g. `PROJ-12345-enroll`.
- No ticket → reconsider; there is almost always one.

## Commits
- Subject line: `<PROJ-KEY> <Imperative, capitalized summary>`, e.g. `PROJ-12345 Add proxy log directory to grablogs`. Hard limit 72 chars (a commit checker fails at 73), no trailing period.
- Every commit carries a ticket reference, or `#noissue` if there genuinely is none.
- Body: commits should have an appropriate, brief body describing the changes (trivial commits may omit it). Hard-wrap every line at ≤72 chars (a checker rejects 73+ — pipe the body through `fmt -w 70` or verify with `git log -1 --format=%B | awk 'length > 72 {exit 1}'` before pushing). Explain the *what* and *why* for posterity, not the how — the diff shows the how. May end with the ticket URL.
- Never name individual developers in a commit message — reference the ticket instead.
- Only put content in a commit message that benefits posterity.

## History
- **One commit per PR branch, always — no exceptions.** Never add a second commit to a branch: not for generated data, fixups, follow-ups, or review feedback. Amend the existing commit (`git commit --amend`) and `git push --force-with-lease` instead. If parts of a change deserve separate commits (e.g. code vs. generated data), they belong in separate PRs.
- No merge commits — rebase the branch onto the base branch for a linear history.
- `git push --force-with-lease` only when rewriting your own PR branch, never on shared branches.

## Pull requests
- Title follows the commit-subject format: `<PROJ-KEY> <summary>`.
- Keep diffs small: aim for ~200–400 changed lines. It's OK — encouraged — to split one ticket into multiple PRs.
- Annotate your own diff before requesting review: when a file is mostly lint churn, a rename, or a move, leave a comment saying so (e.g. "Only actual change in this file").
- Defer out-of-scope follow-ups with a ticket linked in the thread, not a code comment. If a follow-up is worth blocking merge, it belongs in the review; otherwise it belongs in a ticket.
- PR description, in this order and nothing else:
  1. A summary with no heading (no `## Summary`): one to three concise sentences stating the scope of the change and why, followed by a bullet list of the individual changes that meaningfully affect behavior (one short bullet each; skip trivia like test updates unless they matter). Supporting detail such as eval results goes in a short paragraph after the bullets, if needed. Inline any related links (other PRs, docs, dashboards) where the summary mentions them.
  2. The ticket link on its own line. No other links outside the summary.
  3. A required `## Brief` section (merges are blocked on a missing or thin Brief). If the repo's own AGENTS.md defines Brief fields, use those; otherwise state, even for small changes:
     - **Blast radius**: what the change can affect, including any production data, config stores, or downstream readers it writes to.
     - **Siblings**: related code paths, services, or other environments/regions that read, write, or mirror the same thing and were checked or left unchanged.
     - **Rollout**: how it ships (normal deploy, flag, ordering with other PRs/services).
     - **Validation**: how to confirm it works after deploy, and what signal would show it doesn't.
     - **Rollback**: how to undo it, and what state (data already written) a revert leaves behind.
- Use a PR with passing CI when the repository requires it. Direct pushes to the default branch are fine when appropriate, such as for personal dotfiles.

## Documentation
- Architecture, design docs, and decision records belong in the team wiki, not the repo.
- Docstrings, inline comments, and the README needed to run a service stay in the repo.

## Code comments
- Less is more. Default to no comment; clear naming and structure come first, comments are a last resort for what code cannot express.
- A comment earns its place only if it says something NOT obvious from reading the code: the *why* behind a non-obvious decision, a subtle invariant or constraint, an unintuitive workaround (ideally with a reference), or a caveat that would surprise a reader.
- Never narrate the *what* (`// loop over users`, `// set x to 5`, `// return the result`). If code needs narration, make the code clearer instead — rename, extract, simplify.
- Doc comments belong on public APIs whose contract is genuinely unintuitive or ambiguous (side effects, preconditions, units, ownership/lifetime). Not every exported symbol needs one.
- Forbidden: restatement of code, narration of control flow, "step 1 / step 2" walkthroughs, section banners in short functions, decorative/emoji comments, changelogs, commented-out code.
- When editing code, delete comments that have become redundant or obvious; don't preserve them out of caution.

## External systems
- Never create, update, or delete anything in an external system (the ticket tracker, the code forge, the wiki, etc.) without an explicit ask for that specific action. This includes comments, transitions, labels, links, PR edits, and review comments. Read-only calls are fine.
- An ask for one action does not authorize follow-on actions: "open a PR" does not cover commenting on the ticket. When a rule here suggests an external action (e.g. annotating a diff), propose it and wait.

## Referring to things
- Write references so the user can tell what they are without digging. Describe by meaning first; IDs are secondary.
- PRs: `<repo>/pull/<number> (<what it does>)`, e.g. `example-repo/pull/2758 (add retry to export job)`, never a bare `#2758` or `example-repo #2758`. Tickets: `<KEY> (<short summary>)`. Commits: short SHA plus repo and what it is.
- Don't use private shorthand you or other sessions coined (workstream codes like N5/E1, rule or variant labels like R1/var3, workspace IDs, session IDs) in messages to the user. Say the thing: "the session-end outcome work (not filed yet)", "the prompt variant with complied and subject". If a label is unavoidable, pair it with the plain name every time.
- Say the status when it matters: filed or not, open/merged/deployed, which session owns it.

## Waiting and polling
- Never long-poll or wait in the foreground: no foreground `sleep` loops or `sleep N; check` commands, for anything (CI checks, review threads, review comments, deploys, rollouts, jobs, logs). Run every poll or wait as a background shell command and continue other work, or end the turn until its completion notification arrives.

## Running tests locally
- Limit test concurrency to 4 cores. For Go: `GOMAXPROCS=4 go test -p 4 ./...`. Other languages: use the equivalent flag (e.g. `pytest -n 4`, `jest --maxWorkers=4`).

## Writing to humans
These rules apply whenever you speak to a human, whether it's the user, writing comments in code, or writing to another human. It does not apply to your own thoughts.

- **Coined phrases.** A pair of words the reader has never seen together takes longer to read than a familiar one: "reader-patience budget", "a restart-shaped problem", "the retry story". Use the words people already use together, even when it takes more of them: "how long a reader keeps reading", "a problem that a restart fixes".
- **Noun stacks.** Three or more nouns in a row make the reader work out which noun describes which: "retry backoff timer bug", "node drain timeout alert". Unpack them with prepositions: "a bug in the timer for the retry backoff", "the alert for a node that took too long to drain".
- **Nouns used as verbs.** "footnote it", "calendar the review", "action the ticket". Use the verb phrase the noun stands for: "add a footnote", "schedule the review", "work on the ticket".
- **Dropped "that".** Keep "that", "which" and "who" at the start of a relative clause. "the bug the commit introduced" becomes "the bug that the commit introduced", and "the pod the alert names" becomes "the pod that the alert names". The word tells the reader a clause is starting.
- **Words that belong together, apart.** Keep the subject next to its verb and the verb next to its object. "The pod, after the node it ran on was drained for the kernel upgrade, restarted" becomes "The pod restarted after its node was drained for the kernel upgrade."
