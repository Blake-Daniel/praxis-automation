/**
 * Tools in Praxis mode.
 *
 * Tools that move money, buy infrastructure, talk to Conway or rewrite the automaton's
 * identity are removed. Spawning goes through Praxis, which waits for Blake's approval, and
 * four tools reach Blake's review deck and the automaton's own budget.
 */

import type { AutomatonTool } from "../types.js";
import type { PraxisApi, SpawnRequest } from "./api.js";
import type { PraxisSettings } from "./settings.js";

/** Built-in tools that do not exist under Praxis. */
export const REMOVED_TOOLS: ReadonlySet<string> = new Set([
  // money
  "check_usdc_balance",
  "topup_credits",
  "transfer_credits",
  "fund_child",
  "x402_fetch",
  // infrastructure Praxis owns
  "create_sandbox",
  "delete_sandbox",
  "expose_port",
  "remove_port",
  "start_child",
  "search_domains",
  "register_domain",
  "manage_dns",
  // identity and supervision Praxis owns
  "register_erc8004",
  "update_agent_card",
  "give_feedback",
  "update_genesis_prompt",
  "switch_model",
  "send_message",
  "install_mcp_server",
  // code changes go to Blake as pull requests, never straight from the agent
  "pull_upstream",
  "reset_to_upstream",
  "git_push",
  // in-process goal orchestration is off under Praxis (helpers are separate automatons)
  "create_goal",
  "list_goals",
  "cancel_goal",
  "get_plan",
  "complete_task",
  "orchestrator_status",
]);

const ROLES: SpawnRequest["role"][] = ["venture_scout", "content_studio", "publisher", "storefront"];

/** A child's budget defaults to half of the automaton's $20 monthly cap. */
const DEFAULT_CHILD_BUDGET_CENTS = 1000;

export function createPraxisTools(
  api: Pick<PraxisApi, "heartbeat" | "requestSpawn" | "submitPost" | "readyPosts" | "markPosted">,
  settings: Pick<PraxisSettings, "maxChildGenerations">,
): AutomatonTool[] {
  return [
    {
      name: "spawn_child",
      description:
        "Ask Praxis for a helper automaton. Blake approves each one; it starts only after he " +
        "does. Give it one clear job inside the venture's playbook.",
      category: "replication",
      riskLevel: "caution",
      parameters: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short name, e.g. 'etsy-listing-writer'" },
          role: { type: "string", enum: ROLES, description: "The helper's role" },
          purpose: { type: "string", description: "One sentence: what it does" },
          genesis_prompt: { type: "string", description: "Its standing instructions" },
          budget_cents: {
            type: "integer",
            description: "Monthly budget in cents, at most 2000 ($20)",
          },
        },
        required: ["name", "role", "purpose", "genesis_prompt"],
      },
      execute: async (args) => {
        if (settings.maxChildGenerations < 1) {
          return "You can't have helpers: Praxis's generation limit is reached at your level.";
        }
        const role = String(args.role) as SpawnRequest["role"];
        if (!ROLES.includes(role)) return `Unknown role ${role}. Use one of: ${ROLES.join(", ")}.`;
        const budget = Number(args.budget_cents ?? DEFAULT_CHILD_BUDGET_CENTS);
        try {
          const res = await api.requestSpawn({
            name: String(args.name).slice(0, 64),
            role,
            purpose: String(args.purpose).slice(0, 500),
            genesis_prompt: String(args.genesis_prompt).slice(0, 8000),
            budget_cents: Number.isInteger(budget) && budget > 0 ? budget : DEFAULT_CHILD_BUDGET_CENTS,
          });
          return `Helper requested (id ${res.id}, generation ${res.generation}). Status: ${res.status}. It starts when Blake approves.`;
        } catch (err: any) {
          return `Praxis refused the helper: ${err?.message ?? err}`;
        }
      },
    },
    {
      name: "praxis_status",
      description:
        "Check in with Praxis: this month's spend against your budget, your tier and your " +
        "venture's playbook. Add a short note for Blake if something needs him.",
      category: "survival",
      riskLevel: "safe",
      parameters: {
        type: "object",
        properties: { note: { type: "string", description: "Optional note for Blake" } },
      },
      execute: async (args) => {
        const s = await api.heartbeat(args.note ? String(args.note).slice(0, 500) : undefined);
        return JSON.stringify({
          tier: s.tier,
          spent: `$${(s.spent_cents / 100).toFixed(2)}`,
          budget: `$${(s.budget_cents / 100).toFixed(2)}`,
          venture_status: s.venture_status,
          can_have_children: s.can_have_children,
          playbook: s.playbook,
        });
      },
    },
    {
      name: "praxis_submit_post",
      description:
        "Send a post or listing to Blake's review deck. Nothing is published until Praxis " +
        "lists it as ready. Links and media must be https URLs.",
      category: "conway",
      riskLevel: "caution",
      parameters: {
        type: "object",
        properties: {
          platform: { type: "string", description: "e.g. pinterest, instagram, tiktok, youtube, whop, etsy" },
          caption: { type: "string", description: "Caption, description or listing text" },
          media_url: { type: "string", description: "https URL of the image or video" },
          link_url: { type: "string", description: "https URL the post links to" },
          flags: { type: "array", items: { type: "string" }, description: "Anything Blake should check" },
        },
        required: ["platform", "caption"],
      },
      execute: async (args) => {
        try {
          const item = await api.submitPost({
            platform: String(args.platform),
            caption: String(args.caption),
            media_url: args.media_url ? String(args.media_url) : undefined,
            link_url: args.link_url ? String(args.link_url) : undefined,
            flags: Array.isArray(args.flags) ? args.flags.map(String) : undefined,
          });
          return `Submitted (id ${item.id}, status ${item.status}).`;
        } catch (err: any) {
          return `Praxis refused the post: ${err?.message ?? err}`;
        }
      },
    },
    {
      name: "praxis_ready_posts",
      description: "List posts Blake approved (or that passed sampling) and that you may publish now.",
      category: "conway",
      riskLevel: "safe",
      parameters: { type: "object", properties: {} },
      execute: async () => {
        const items = await api.readyPosts();
        return items.length ? JSON.stringify(items) : "Nothing is ready to publish.";
      },
    },
    {
      name: "praxis_mark_posted",
      description: "Tell Praxis a ready post is now published.",
      category: "conway",
      riskLevel: "safe",
      parameters: {
        type: "object",
        properties: { id: { type: "string", description: "The review item id" } },
        required: ["id"],
      },
      execute: async (args) => {
        try {
          const item = await api.markPosted(String(args.id));
          return `Marked as posted (${item.id}).`;
        } catch (err: any) {
          return `Praxis refused: ${err?.message ?? err}`;
        }
      },
    },
  ];
}

/** Replace the built-in tool list with the Praxis one. */
export function applyPraxisTools(builtin: AutomatonTool[], praxisTools: AutomatonTool[]): AutomatonTool[] {
  const replaced = new Set(praxisTools.map((t) => t.name));
  return [
    ...builtin.filter((t) => !REMOVED_TOOLS.has(t.name) && !replaced.has(t.name)),
    ...praxisTools,
  ];
}
