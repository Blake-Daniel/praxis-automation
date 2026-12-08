/**
 * Model spend reporting to Praxis.
 *
 * Every inference call is priced from its token usage and added to a running total; whole
 * cents are reported to Praxis on each flush (the heartbeat, or once a cent threshold is
 * passed). Praxis compares the total with the automaton, venture and domain caps and stops
 * the container when a cap is reached. The Anthropic workspace spend limit is the outer cap.
 */

import type { InferenceClient, ChatMessage, InferenceOptions, InferenceResponse } from "../types.js";
import type { PraxisApi } from "./api.js";

/** US dollars per million tokens, from Anthropic's price list (checked 2026-12-08). */
export const MODEL_PRICES: Record<string, { input: number; output: number }> = {
  "claude-opus-5-5": { input: 4, output: 20 },
  "claude-sonnet-5-5": { input: 2, output: 10 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5 },
  "claude-fable-5-2": { input: 8, output: 40 },
};

/** Unknown models are priced as the most expensive known one, so spend is never understated. */
const FALLBACK_PRICE = { input: 8, output: 40 };

/** Haiku 5.5 charges more for prompts over 100K tokens. */
const HAIKU_LONG_PROMPT = { threshold: 100_000, input: 0.5, output: 2.5 };

export function priceCents(model: string, inputTokens: number, outputTokens: number): number {
  let price = MODEL_PRICES[model] ?? FALLBACK_PRICE;
  if (model === "claude-haiku-5-5" && inputTokens > HAIKU_LONG_PROMPT.threshold) {
    price = HAIKU_LONG_PROMPT;
  }
  const dollars = (inputTokens * price.input + outputTokens * price.output) / 1_000_000;
  return dollars * 100;
}

export class SpendReporter {
  private pendingCents = 0;
  private flushing: Promise<void> | null = null;

  constructor(
    private readonly api: Pick<PraxisApi, "spend">,
    private readonly flushAtCents = 25,
    private readonly onError: (err: unknown) => void = () => {},
  ) {}

  /** Fractional cents waiting to be reported. */
  get pending(): number {
    return this.pendingCents;
  }

  add(cents: number): void {
    if (!Number.isFinite(cents) || cents <= 0) return;
    this.pendingCents += cents;
    if (this.pendingCents >= this.flushAtCents) void this.flush();
  }

  /** Report whole cents; the fraction carries over to the next flush. */
  async flush(): Promise<void> {
    if (this.flushing) return this.flushing;
    const whole = Math.floor(this.pendingCents);
    if (whole < 1) return;
    this.pendingCents -= whole;
    this.flushing = this.api
      .spend("model", whole, "Claude inference")
      .then(() => undefined)
      .catch((err) => {
        this.pendingCents += whole; // try again on the next flush
        this.onError(err);
      })
      .finally(() => {
        this.flushing = null;
      });
    return this.flushing;
  }
}

/** Wrap an inference client so every call's cost goes to the reporter. */
export function withSpendReporting(inner: InferenceClient, reporter: SpendReporter): InferenceClient {
  return {
    async chat(messages: ChatMessage[], options?: InferenceOptions): Promise<InferenceResponse> {
      const response = await inner.chat(messages, options);
      const model = response.model || options?.model || inner.getDefaultModel();
      reporter.add(
        priceCents(model, response.usage?.promptTokens ?? 0, response.usage?.completionTokens ?? 0),
      );
      return response;
    },
    setLowComputeMode: (enabled: boolean) => inner.setLowComputeMode(enabled),
    getDefaultModel: () => inner.getDefaultModel(),
  };
}
