/**
 * Model routing in Praxis mode.
 *
 * Routine agent steps use the agent model (Haiku 5.5 by default); planning, safety checks
 * and summaries use the plan model (Sonnet 5.5) while the budget is healthy. When Praxis
 * puts the automaton on its low tier, everything drops to the agent model with shorter
 * answers. At zero budget nothing runs: Praxis stops the container anyway.
 */

import type { ModelPreference, RoutingMatrix } from "../types.js";

const OFF: ModelPreference = { candidates: [], maxTokens: 0, ceilingCents: 0 };

/** Large enough that adaptive thinking leaves room for the answer. */
const FULL = 16_000;
const SHORT = 8_000;

export function praxisRoutingMatrix(agentModel: string, planModel: string): RoutingMatrix {
  const healthy = {
    agent_turn: { candidates: [agentModel], maxTokens: FULL, ceilingCents: -1 },
    heartbeat_triage: { candidates: [agentModel], maxTokens: SHORT, ceilingCents: -1 },
    safety_check: { candidates: [planModel, agentModel], maxTokens: FULL, ceilingCents: -1 },
    summarization: { candidates: [agentModel], maxTokens: SHORT, ceilingCents: -1 },
    planning: { candidates: [planModel, agentModel], maxTokens: FULL, ceilingCents: -1 },
  };
  const lean = {
    agent_turn: { candidates: [agentModel], maxTokens: SHORT, ceilingCents: -1 },
    heartbeat_triage: { candidates: [agentModel], maxTokens: SHORT, ceilingCents: -1 },
    safety_check: { candidates: [agentModel], maxTokens: SHORT, ceilingCents: -1 },
    summarization: { candidates: [agentModel], maxTokens: SHORT, ceilingCents: -1 },
    planning: { candidates: [agentModel], maxTokens: SHORT, ceilingCents: -1 },
  };
  return {
    high: healthy,
    normal: healthy,
    low_compute: lean,
    critical: lean,
    dead: {
      agent_turn: OFF,
      heartbeat_triage: OFF,
      safety_check: OFF,
      summarization: OFF,
      planning: OFF,
    },
  };
}
