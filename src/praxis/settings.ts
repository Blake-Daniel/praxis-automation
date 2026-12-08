/**
 * Praxis mode settings.
 *
 * When PRAXIS_URL is set, this automaton runs under Praxis (Blake's supervisor) instead of
 * Conway Cloud: no wallet funding, no Conway API, no on-chain registry. Praxis holds the
 * budget, approves every child, reviews every post and can stop the container at any time.
 * Everything here comes from the environment Praxis passes to the container.
 */

export interface PraxisSettings {
  url: string;
  token: string;
  automatonId: string;
  venture: string;
  name: string;
  role: string;
  genesisPrompt: string;
  generation: number;
  /** How many generations may still come below this one (0 = no children). */
  maxChildGenerations: number;
  /** Model for routine agent steps. */
  model: string;
  /** Model for planning and safety checks. */
  planModel: string;
  heartbeatMs: number;
}

export const DEFAULT_AGENT_MODEL = "claude-haiku-5-5";
export const DEFAULT_PLAN_MODEL = "claude-sonnet-5-5";

export function isPraxisMode(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.PRAXIS_URL && env.PRAXIS_URL.trim());
}

function required(env: NodeJS.ProcessEnv, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`Praxis mode needs ${name} in the environment.`);
  return value;
}

function nonNegativeInt(raw: string | undefined, fallback: number): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function loadPraxisSettings(env: NodeJS.ProcessEnv = process.env): PraxisSettings {
  const url = required(env, "PRAXIS_URL").replace(/\/+$/, "");
  if (!/^https?:\/\//.test(url)) throw new Error("PRAXIS_URL must start with http:// or https://");
  return {
    url,
    token: required(env, "PRAXIS_AUTOMATON_TOKEN"),
    automatonId: required(env, "PRAXIS_AUTOMATON_ID"),
    venture: env.PRAXIS_VENTURE?.trim() || "unknown",
    name: env.PRAXIS_AUTOMATON_NAME?.trim() || "praxis-automaton",
    role: env.PRAXIS_ROLE?.trim() || "venture_scout",
    genesisPrompt: env.PRAXIS_GENESIS_PROMPT?.trim() || "",
    generation: nonNegativeInt(env.PRAXIS_GENERATION, 1),
    maxChildGenerations: nonNegativeInt(env.PRAXIS_MAX_CHILD_GENERATIONS, 0),
    model: env.PRAXIS_MODEL?.trim() || DEFAULT_AGENT_MODEL,
    planModel: env.PRAXIS_PLAN_MODEL?.trim() || DEFAULT_PLAN_MODEL,
    heartbeatMs: nonNegativeInt(env.PRAXIS_HEARTBEAT_MS, 5 * 60_000) || 5 * 60_000,
  };
}
