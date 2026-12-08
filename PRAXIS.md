# Praxis mode

This repository is a fork of [Conway Research's Automaton](https://github.com/Conway-Research/automaton)
(MIT, see `LICENSE`), changed so each automaton runs under **Praxis**, Blake's supervisor, instead of
Conway Cloud. When `PRAXIS_URL` is set, the automaton:

- **Holds and moves no money.** All treasury limits are zero. Tools that pay, top up, transfer,
  buy domains or fetch paid x402 endpoints are removed (`src/praxis/tools.ts`), and the Conway
  client is replaced by `PraxisClient`, which refuses those calls (`src/praxis/client.ts`).
- **Reports every inference cost.** Each Claude call is priced from its token usage and reported
  to Praxis (`src/praxis/spend.ts`). Praxis stops the automaton, pauses the venture or stops
  everything when a cap is hit. The venture's Anthropic workspace spend limit is the outer cap.
- **Checks in every 5 minutes.** Praxis stops an automaton that is silent for 30 minutes. When
  Praxis says the venture is paused, the automaton goes to sleep.
- **Asks for children.** `spawn_child` sends a request to Praxis; Blake approves each one and
  Praxis starts it as a new container. No sandboxes are bought.
- **Sends every post to Blake's review deck** (`praxis_submit_post`) and publishes only what
  Praxis lists as ready.
- **Thinks with Claude.** Haiku 5.5 for routine steps, Sonnet 5.5 for planning and safety checks;
  everything drops to Haiku on Praxis's low tier (`src/praxis/routing.ts`). Sampling parameters
  are never sent to current Claude models, which reject them.
- **Can't edit its own guardrails.** Every policy rule (including `financial.ts`, which upstream
  left editable), the Praxis files, the loop and the built entry point are protected from
  self-modification. Note this protects the `edit_own_file` path; the shell can still write files
  inside the container, so the hard limits live outside it: Praxis's caps, approvals and kill
  switch, the container's memory and CPU limits, and the Anthropic workspace limit.
- **Has no Conway, wallet funding, registry, social relay or in-process worker pools.** Code
  changes reach the agent only through pull requests to this repository.

## Build and run

On the Mac, from this folder:

```bash
docker build -t praxis-automaton:latest .
```

Praxis starts containers from that image (set `PRAXIS_VENTURES_HOST=docker` in Praxis's `.env`)
and passes these variables; nothing secret is in the image:

| Variable | What it is |
| --- | --- |
| `PRAXIS_URL` | Where Praxis listens, e.g. `http://host.docker.internal:8000` |
| `PRAXIS_AUTOMATON_TOKEN` | This automaton's own token (Praxis keeps only its hash) |
| `PRAXIS_AUTOMATON_ID`, `PRAXIS_VENTURE`, `PRAXIS_AUTOMATON_NAME`, `PRAXIS_ROLE` | Identity |
| `PRAXIS_GENESIS_PROMPT` | Standing instructions, written from the approved playbook |
| `PRAXIS_GENERATION`, `PRAXIS_MAX_CHILD_GENERATIONS` | Place in the family tree |
| `PRAXIS_MODEL`, `PRAXIS_PLAN_MODEL` | Claude models (defaults Haiku 5.5 and Sonnet 5.5) |
| `ANTHROPIC_API_KEY` | The venture's Anthropic workspace key |

Without `PRAXIS_URL` the code behaves as upstream Automaton.
