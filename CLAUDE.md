# ChatTidy

## Agent skills

### Issue tracker

Issues and specs live in GitHub Issues on Kyu-seok/chat-tidy (via `gh`). See `docs/agents/issue-tracker.md`.

### Triage labels

Default vocabulary: needs-triage, needs-info, ready-for-agent, ready-for-human, wontfix. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: `GLOSSARY.md` + `docs/adr/` at the repo root. See `docs/agents/domain.md`.

## Building

- Test seams (fake Platforms, fake Chrome, `renderPanel`): `src/testing/`.
- Hung test run: `scripts/debug/catch-hung-vitest.sh` pauses the stuck worker and prints its JS stack and test.
- `/implement-spec` cap: 3 implementers.
