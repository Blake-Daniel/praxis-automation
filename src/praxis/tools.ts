/**
 * Tools in Praxis mode.
 *
 * Tools that move money, buy infrastructure, talk to Conway or rewrite the automaton's
 * identity are removed. Spawning goes through Praxis, which waits for Blake's approval, and
 * four tools reach Blake's review deck and the automaton's own budget.
 */

import type { AutomatonTool } from "../types.js";
import type { MediaKind, PraxisApi, SpawnRequest } from "./api.js";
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
  api: Pick<PraxisApi, "heartbeat" | "requestSpawn" | "submitPost" | "readyPosts" | "markPosted" | "makeMedia" | "fetchFootage" | "fileUrl">,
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
        "lists it as ready. media_url is a file you made with the praxis_make_* tools " +
        "(/media/...) or an https URL; link_url must be https.",
      category: "conway",
      riskLevel: "caution",
      parameters: {
        type: "object",
        properties: {
          platform: { type: "string", description: "e.g. pinterest, instagram, tiktok, youtube, whop, etsy, kdp" },
          caption: { type: "string", description: "Caption, description or listing text" },
          media_url: { type: "string", description: "The url a praxis_make_* tool returned, or an https URL" },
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
    mediaTool(api, "praxis_make_image", "image",
      "Make an original image for a draft (pin graphic, video scene, thumbnail). Describe it " +
        "plainly; never ask for a real product's photo, a logo or a real person. Costs about 4 " +
        "cents and counts against your budget. Returns an id and url.",
      {
        prompt: { type: "string", description: "What the image shows, its style and any short text on it" },
        aspect: { type: "string", description: "1:1, 2:3 (pins), 3:4, 9:16 (reels) or 16:9" },
      },
      ["prompt"]),
    mediaTool(api, "praxis_make_voiceover", "voice",
      "Turn a script into a spoken voiceover (mp3). Under 2,500 characters. Returns an id, url " +
        "and its length in seconds.",
      { text: { type: "string", description: "Exactly what the voice says" } },
      ["text"]),
    mediaTool(api, "praxis_make_video", "video",
      "Put together a vertical 1080x1920 video: each scene is one of your images with a short " +
        "caption. With a voiceover the scenes stretch to its length. Up to 12 scenes, 90 seconds. " +
        "Returns the video's url to use as media_url.",
      {
        scenes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              image_id: { type: "string" },
              text: { type: "string", description: "On-screen caption, under 120 characters" },
              seconds: { type: "number" },
            },
            required: ["image_id"],
          },
        },
        voiceover_id: { type: "string", description: "Optional id from praxis_make_voiceover" },
      },
      ["scenes"]),
    {
      name: "praxis_fetch_footage",
      description:
        "Have Praxis download a campaign's footage or guide onto the Mac: Google Drive folders, " +
        "files and Docs (Docs come back as text), Twitch VODs and YouTube videos, or a direct " +
        "file link. For a long stream give start/end in seconds to fetch only that window. " +
        "Returns the files with a url: pass a video's url to praxis_cut_clip as source_url, and " +
        "read a document with curl on its read_url. 20 fetches a day. A link that is a web page " +
        "needing a sign-in is refused: tell Blake in your note which one.",
      category: "conway",
      riskLevel: "caution",
      parameters: {
        type: "object",
        properties: {
          url: { type: "string", description: "The campaign's https link" },
          start: { type: "number", description: "Optional: seconds into a stream to start" },
          end: { type: "number", description: "Optional: seconds into a stream to stop" },
        },
        required: ["url"],
      },
      execute: async (args) => {
        try {
          const body: { url: string; start?: number; end?: number } = { url: String(args.url) };
          if (args.start !== undefined) body.start = Number(args.start);
          if (args.end !== undefined) body.end = Number(args.end);
          const files = await api.fetchFootage(body);
          return JSON.stringify(
            files.map((f) => (f.kind === "document" ? { ...f, read_url: api.fileUrl(f.url) } : f)),
          );
        } catch (err: any) {
          return `Praxis couldn't fetch it: ${err?.message ?? err}`;
        }
      },
    },
    mediaTool(api, "praxis_cut_clip", "clip",
      "Cut a vertical clip (max 90 seconds) from campaign footage, with a caption on top (put " +
        "the disclosure there). Use a video url from praxis_fetch_footage (/media/...) or a " +
        "direct https file link. Only use footage the brief allows.",
      {
        source_url: { type: "string", description: "/media/... from praxis_fetch_footage, or an https file link" },
        start: { type: "number", description: "Start, in seconds" },
        end: { type: "number", description: "End, in seconds" },
        caption: { type: "string", description: "Top caption, e.g. 'Ad · Warzone Season 1'" },
      },
      ["source_url", "start", "end"]),
    mediaTool(api, "praxis_make_book_interior", "book",
      "Coloring books: turn 12 to 100 of your page images (ids from praxis_make_image, in order) " +
        "into a print-ready Amazon KDP interior PDF: 8.5 x 11 in, 300 dpi, pure black lines, a " +
        "blank back after every page, optional title page. Free. Returns its url and page count; " +
        "use that page count for the cover.",
      {
        page_ids: { type: "array", items: { type: "string" }, description: "Page image ids, in book order" },
        title: { type: "string", description: "Optional title for a 'This book belongs to' first page" },
      },
      ["page_ids"]),
    mediaTool(api, "praxis_make_book_cover", "cover",
      "Coloring books: make the full-wrap KDP paperback cover PDF (back, spine, front) with the " +
        "right spine width, from a front image you made (aspect 3:4; keep its top third simple, " +
        "the title goes there). Free. Returns the cover PDF url and a preview_url PNG: submit " +
        "the book with media_url = preview_url and both PDF urls in the caption.",
      {
        front_id: { type: "string", description: "Image id for the front cover art" },
        pages: { type: "number", description: "Page count from praxis_make_book_interior" },
        title: { type: "string" },
        subtitle: { type: "string" },
        author: { type: "string", description: "Brand or pen name on the front" },
        back_text: { type: "string", description: "Short back-cover description, under 900 characters" },
      },
      ["front_id", "pages", "title"]),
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

function mediaTool(
  api: Pick<PraxisApi, "makeMedia">,
  name: string,
  kind: MediaKind,
  description: string,
  properties: Record<string, unknown>,
  required: string[],
): AutomatonTool {
  return {
    name,
    description,
    category: "conway",
    riskLevel: "caution",
    parameters: { type: "object", properties, required },
    execute: async (args) => {
      try {
        const file = await api.makeMedia(kind, args as Record<string, unknown>);
        return JSON.stringify(file);
      } catch (err: any) {
        return `Praxis couldn't make it: ${err?.message ?? err}`;
      }
    },
  };
}

/** Replace the built-in tool list with the Praxis one. */
export function applyPraxisTools(builtin: AutomatonTool[], praxisTools: AutomatonTool[]): AutomatonTool[] {
  const replaced = new Set(praxisTools.map((t) => t.name));
  return [
    ...builtin.filter((t) => !REMOVED_TOOLS.has(t.name) && !replaced.has(t.name)),
    ...praxisTools,
  ];
}
