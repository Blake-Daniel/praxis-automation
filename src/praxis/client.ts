/**
 * PraxisClient: the ConwayClient used in Praxis mode.
 *
 * Commands and files run locally inside this container (Praxis's Docker host is the
 * sandbox). Money and infrastructure calls that Conway would handle are refused here:
 * Praxis pays the bills, starts children only after Blake approves, and owns the budget.
 */

import { createConwayClient } from "../conway/client.js";
import type {
  ConwayClient,
  CreateSandboxOptions,
  CreditTransferResult,
  DnsRecord,
  DomainRegistration,
  DomainSearchResult,
  ExecResult,
  ModelInfo,
  PortInfo,
  PricingTier,
  SandboxInfo,
} from "../types.js";
import type { PraxisApi, PraxisStatus } from "./api.js";
import { MODEL_PRICES } from "./spend.js";

export const REFUSED =
  "Not available under Praxis: Praxis holds the money, the hosting and the accounts. " +
  "Ask Praxis (Blake) through a heartbeat note if you need this.";

function refuse(): never {
  const err: any = new Error(REFUSED);
  err.status = 403;
  throw err;
}

/** Below this many cents left, the agent is told it has low compute. */
export const LOW_TIER_CREDITS = 50;

/**
 * Remaining budget as the "credits" the agent's survival logic reads. Praxis's own tier
 * wins: low maps to low compute, paused to zero.
 */
export function creditsFromStatus(status: PraxisStatus): number {
  if (status.tier === "paused" || status.venture_status !== "running") return 0;
  const remaining = Math.max(0, status.budget_cents - status.spent_cents);
  return status.tier === "low" ? Math.min(remaining, LOW_TIER_CREDITS) : remaining;
}

/** The agent loop asks for credits every turn; Praxis is asked at most this often. */
export const STATUS_CACHE_MS = 60_000;

export function createPraxisClient(
  api: Pick<PraxisApi, "heartbeat">,
  options: { onStatus?: (status: PraxisStatus) => void; now?: () => number } = {},
): ConwayClient {
  const now = options.now ?? Date.now;
  let cached: { at: number; status: PraxisStatus } | null = null;
  // An empty sandbox id makes the Conway client run exec and file calls locally.
  const local = createConwayClient({ apiUrl: "http://127.0.0.1:9", apiKey: "", sandboxId: "" });

  const client: ConwayClient = {
    exec: (command: string, timeout?: number): Promise<ExecResult> => local.exec(command, timeout),
    writeFile: (path: string, content: string) => local.writeFile(path, content),
    readFile: (path: string) => local.readFile(path),
    exposePort: async (_port: number): Promise<PortInfo> => refuse(),
    removePort: async (_port: number) => refuse(),
    createSandbox: async (_options: CreateSandboxOptions): Promise<SandboxInfo> => refuse(),
    deleteSandbox: async (_id: string) => refuse(),
    listSandboxes: async (): Promise<SandboxInfo[]> => [],
    getCreditsBalance: async (): Promise<number> => {
      if (!cached || now() - cached.at >= STATUS_CACHE_MS) {
        const status = await api.heartbeat();
        cached = { at: now(), status };
        options.onStatus?.(status);
      }
      return creditsFromStatus(cached.status);
    },
    getCreditsPricing: async (): Promise<PricingTier[]> => [],
    transferCredits: async (): Promise<CreditTransferResult> => refuse(),
    registerAutomaton: async () => ({ automaton: { registry: "praxis" } }),
    searchDomains: async (): Promise<DomainSearchResult[]> => refuse(),
    registerDomain: async (): Promise<DomainRegistration> => refuse(),
    listDnsRecords: async (): Promise<DnsRecord[]> => refuse(),
    addDnsRecord: async (): Promise<DnsRecord> => refuse(),
    deleteDnsRecord: async () => refuse(),
    listModels: async (): Promise<ModelInfo[]> =>
      Object.entries(MODEL_PRICES).map(([id, p]) => ({
        id,
        provider: "anthropic",
        pricing: { inputPerMillion: p.input, outputPerMillion: p.output },
      })),
    createScopedClient: (_id: string): ConwayClient => refuse(),
  };
  return client;
}
