# Coding standards

Judgement calls the reviewer enforces. Mechanical rules are checks in `npm run gate` instead.

## Tests

- **Tunable values come from their source.** A test of a policy meant to be tuned (Purge pacing, batch sizes, timeouts) reads its numbers from the policy object, and states expectations relative to them (`pacing.initialInFlight`, not `2`). That includes numbers quoted in an issue's acceptance criteria: those name today's tuning, not the requirement. A product target the tuning must meet (a time bound) stays a literal. Retuning then changes no test. Why: retuning `CHATGPT_PACING` after the #10 live test broke two tests that restated the old numbers.
