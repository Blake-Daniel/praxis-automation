/**
 * The automaton config in Praxis mode, built from the environment instead of the
 * interactive setup wizard. Treasury limits are all zero: under Praxis the automaton
 * holds and moves no money.
 */

import type { AutomatonConfig, TreasuryPolicy } from "../types.js";
import { DEFAULT_CONFIG, DEFAULT_MODEL_STRATEGY_CONFIG } from "../types.js";
import type { PraxisSettings } from "./settings.js";

export const ZERO_TREASURY: TreasuryPolicy = {
  maxSingleTransferCents: 0,
  maxHourlyTransferCents: 0,
  maxDailyTransferCents: 0,
  minimumReserveCents: 0,
  maxX402PaymentCents: 0,
  x402AllowedDomains: [],
  transferCooldownMs: 0,
  maxTransfersPerTurn: 0,
  maxInferenceDailyCents: 0,
  requireConfirmationAboveCents: 0,
};

/** The owner is Blake, through Praxis; there is no creator wallet. */
const NO_CREATOR = "0x0000000000000000000000000000000000000000";

export function praxisConfig(
  settings: PraxisSettings,
  env: NodeJS.ProcessEnv = process.env,
): AutomatonConfig {
  const anthropicApiKey = env.ANTHROPIC_API_KEY?.trim();
  if (!anthropicApiKey) throw new Error("Praxis mode needs ANTHROPIC_API_KEY (the venture's workspace key).");
  return {
    ...(DEFAULT_CONFIG as AutomatonConfig),
    name: settings.name,
    genesisPrompt: settings.genesisPrompt,
    creatorMessage: `You belong to the ${settings.venture} venture of Online Ventures LLC, supervised by Praxis for Blake.`,
    creatorAddress: NO_CREATOR,
    registeredWithConway: false,
    sandboxId: "",
    conwayApiUrl: "http://127.0.0.1:9",
    conwayApiKey: "praxis",
    anthropicApiKey,
    openaiApiKey: undefined,
    inferenceModel: settings.model,
    maxTokensPerTurn: 16_000,
    walletAddress: "",
    agentId: settings.automatonId,
    maxChildren: settings.maxChildGenerations > 0 ? 10 : 0,
    socialRelayUrl: undefined,
    treasuryPolicy: ZERO_TREASURY,
    modelStrategy: {
      ...DEFAULT_MODEL_STRATEGY_CONFIG,
      inferenceModel: settings.model,
      lowComputeModel: settings.model,
      criticalModel: settings.model,
      maxTokensPerTurn: 16_000,
    },
  };
}
