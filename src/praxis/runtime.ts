/**
 * The Praxis runtime for this process: settings, the API client and the spend reporter,
 * set once at start-up when PRAXIS_URL is present.
 */

import { PraxisApi } from "./api.js";
import { SpendReporter } from "./spend.js";
import { isPraxisMode, loadPraxisSettings, type PraxisSettings } from "./settings.js";

export interface PraxisRuntime {
  settings: PraxisSettings;
  api: PraxisApi;
  spend: SpendReporter;
}

let runtime: PraxisRuntime | null = null;

export function startPraxisRuntime(
  env: NodeJS.ProcessEnv = process.env,
  onError: (err: unknown) => void = () => {},
): PraxisRuntime | null {
  if (!isPraxisMode(env)) return null;
  const settings = loadPraxisSettings(env);
  const api = new PraxisApi(settings);
  runtime = { settings, api, spend: new SpendReporter(api, 25, onError) };
  return runtime;
}

export function praxisRuntime(): PraxisRuntime | null {
  return runtime;
}

/** For tests. */
export function setPraxisRuntime(value: PraxisRuntime | null): void {
  runtime = value;
}
