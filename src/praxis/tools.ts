/**
 * Tools in Praxis mode.
 *
 * Tools that move money, buy infrastructure, talk to Conway or rewrite the automaton's
 * identity are removed. Spawning goes through Praxis, which waits for Blake's approval, and
 * four tools reach Blake's review deck and the automaton's own budget.
 */

import type { AutomatonTool } from "../types.js";
import type { MediaKind, PostFields, PraxisApi, SpawnRequest } from "./api.js";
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
  api: Pick<PraxisApi, "heartbeat" | "requestSpawn" | "submitPost" | "readyPosts" | "markPosted" | "makeMedia" | "fetchFootage" | "fileUrl" | "lookAtImages" | "watchVideo" | "stockSearch" | "startImageBatch" | "checkImageBatch">,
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
        "(/media/...) or an https URL; link_url must be https. Fill fields with everything the " +
        "platform's upload form asks for, so Blake can paste each one: a Pinterest pin needs " +
        "fields.title (max 100 chars), fields.alt_text (what the image shows, for screen " +
        "readers, max 500), fields.board (the board name) and up to 10 fields.topics; its " +
        "caption is the pin description (max 800, with the affiliate disclosure). YouTube " +
        "needs fields.title too. A website post (platform website) puts the whole article in " +
        "caption as Markdown (no title line, 500+ words) and needs fields.title, " +
        "fields.description (50-300 chars), fields.room, fields.slug, and fields.prices_checked " +
        "(YYYY-MM-DD) when it links to a store; see your playbook's website rules.",
      category: "conway",
      riskLevel: "caution",
      parameters: {
        type: "object",
        properties: {
          platform: { type: "string", description: "e.g. pinterest, website, instagram, tiktok, youtube, whop, etsy, kdp" },
          caption: { type: "string", description: "Caption, description or listing text" },
          media_url: { type: "string", description: "The url a praxis_make_* tool returned, or an https URL" },
          link_url: { type: "string", description: "https URL the post links to" },
          flags: { type: "array", items: { type: "string" }, description: "Anything Blake should check" },
          fields: {
            type: "object",
            description: "The platform form's other fields",
            properties: {
              title: { type: "string", description: "Pin or video title" },
              alt_text: { type: "string", description: "Pinterest: what the image shows, plainly" },
              board: { type: "string", description: "Pinterest board name" },
              board_section: { type: "string", description: "Optional board section" },
              topics: { type: "array", items: { type: "string" }, description: "Pinterest tagged topics, up to 10" },
              description: { type: "string", description: "Website: 50-300 character summary" },
              room: { type: "string", description: "Website: room page slug, e.g. kitchen, home-reset" },
              slug: { type: "string", description: "Website: lowercase-hyphen address, e.g. small-bathroom-storage-ideas" },
              prices_checked: { type: "string", description: "Website: YYYY-MM-DD you checked the prices" },
              image_url: { type: "string", description: "Website: optional /media/ png or jpg you made" },
              image_alt: { type: "string", description: "Website: what the image shows" },
              image_credit: { type: "string", description: "Website: who made the image" },
              image_license: { type: "string", description: "Website: the image's licence" },
            },
          },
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
            fields: args.fields && typeof args.fields === "object" ? (args.fields as PostFields) : undefined,
          });
          if (item.status === "failed_check") {
            return (
              `Submitted (id ${item.id}) but it FAILED the quality check, so it won't post. ` +
              `Full reason: ${item.note || "(none given)"} ` +
              "Fix exactly that, then submit a new draft; this one doesn't use up today's limit."
            );
          }
          return `Submitted (id ${item.id}, status ${item.status}).`;
        } catch (err: any) {
          return `Praxis refused the post: ${err?.message ?? err}`;
        }
      },
    },
    mediaTool(api, "praxis_make_image", "image",
      "Make an original image for a draft (pin graphic, thumbnail, coloring page). Videos " +
        "can't use images: they need moving footage. Describe it " +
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
    {
      name: "praxis_find_stock_video",
      description:
        "Search free Pixabay stock video for real moving footage: people working, " +
        "phones, offices, kitchens, cities. Free; 40 searches a day. Returns stock_id, length, " +
        "a preview image and the credit. Then call praxis_get_stock_video with the stock_id.",
      category: "conway",
      riskLevel: "safe",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "What the footage shows, e.g. 'barista making coffee'" },
          count: { type: "number", description: "How many results, 1 to 10 (default 6)" },
        },
        required: ["query"],
      },
      execute: async (args) => {
        try {
          const results = await api.stockSearch(String(args.query), args.count ? Number(args.count) : undefined);
          return JSON.stringify(results);
        } catch (err: any) {
          return `Praxis couldn't search: ${err?.message ?? err}`;
        }
      },
    },
    {
      name: "praxis_start_image_batch",
      description:
        "Send many image prompts (up to 60) as one half-price job: about 2 cents an image " +
        "instead of 4. Use it for a book's pages, not for a pin you need now: it takes minutes " +
        "to hours, at most 24. Returns a batch_id. Don't wait for it; check it on a later " +
        "heartbeat with praxis_check_image_batch (your playbook's image_batches_waiting lists " +
        "open ones). 2 batches a day.",
      category: "conway",
      riskLevel: "caution",
      parameters: {
        type: "object",
        properties: {
          prompts: { type: "array", items: { type: "string" }, description: "One prompt per image, in page order" },
          aspect: { type: "string", description: "1:1, 2:3, 3:4 (default), 9:16 or 16:9" },
        },
        required: ["prompts"],
      },
      execute: async (args) => {
        try {
          const prompts = Array.isArray(args.prompts) ? args.prompts.map(String) : [];
          const out = await api.startImageBatch(prompts, args.aspect ? String(args.aspect) : undefined);
          return JSON.stringify(out);
        } catch (err: any) {
          return `Praxis couldn't start the batch: ${err?.message ?? err}`;
        }
      },
    },
    {
      name: "praxis_check_image_batch",
      description:
        "Look in on an image batch. While it's pending or running, move on and check again " +
        "next heartbeat. When it has succeeded you get each image's id and url in prompt " +
        "order (use the ids as page_ids for praxis_make_book_interior); an image the model " +
        "refused shows an error: redo just that one with praxis_make_image.",
      category: "conway",
      riskLevel: "safe",
      parameters: {
        type: "object",
        properties: { batch_id: { type: "string", description: "From praxis_start_image_batch" } },
        required: ["batch_id"],
      },
      execute: async (args) => {
        try {
          return JSON.stringify(await api.checkImageBatch(String(args.batch_id)));
        } catch (err: any) {
          return `Praxis couldn't check the batch: ${err?.message ?? err}`;
        }
      },
    },
    mediaTool(api, "praxis_get_stock_video", "stock",
      "Download a Pixabay clip into your venture, cropped to 1080x1920, sound removed, at most 30 " +
        "seconds. Free. Returns an id for praxis_make_video and a credit line: put the credit " +
        "in the post's caption.",
      { stock_id: { type: "number", description: "From praxis_find_stock_video" } },
      ["stock_id"]),
    mediaTool(api, "praxis_make_ai_clip", "ai-clip",
      "Make a short AI video clip (vertical, about 8-10 seconds) for a shot stock footage can't " +
        "cover. Costs about $1 per clip; your venture has $5 a month for these, so use stock " +
        "first. Describe one continuous shot: subject, action, setting, camera, light. No real " +
        "people, brands or logos. Returns an id for praxis_make_video.",
      { prompt: { type: "string", description: "One continuous shot, described plainly" } },
      ["prompt"]),
    mediaTool(api, "praxis_make_prompt_demo", "prompt-demo",
      "Make a screen video of a REAL prompt typed into an AI chat and the AI's REAL answer " +
        "streaming back (Praxis runs your prompt through a real model; you can't fake the " +
        "answer). This is the core shot for practical-AI tips: viewers see the exact prompt and " +
        "result instead of stock typing footage. Write the prompt exactly as a small-business " +
        "owner would paste it, with their business filled in. title is the on-screen hook at " +
        "the top (under 60 characters); it shows for the first 2.5 seconds, then clears so " +
        "the demo plays clean. Make a fresh demo for each new reel: never reuse an old demo " +
        "id, since the demo code keeps improving and old demos keep their faults. Returns an id (use it as a praxis_make_video scene, " +
        "it's moving footage), its url, and text = the answer word for word: build the " +
        "voiceover and captions from that text only. The answer must fit one phone screen, " +
        "so ask for little: e.g. '3 replies, under 25 words each'; too long and it's refused. " +
        "In praxis_make_video the demo always plays whole from its start (other scenes fit " +
        "around it), so keep the voiceover about as long as the demo plus your other scenes. " +
        "About 2 cents; 6 a day.",
      {
        prompt: { type: "string", description: "The exact prompt to show and run" },
        title: { type: "string", description: "On-screen hook above the chat for the first 2.5 seconds, under 60 characters" },
        seconds: { type: "number", description: "6-15 seconds (default 12)" },
      },
      ["prompt"]),
    mediaTool(api, "praxis_make_video", "video",
      "Edit a vertical 1080x1920 video from real moving footage only: each scene is a clip id " +
        "(praxis_get_stock_video, praxis_make_ai_clip, praxis_cut_clip or praxis_fetch_footage) " +
        "with a short caption. Still images are refused. Short clips loop to fill their time; " +
        "with a voiceover the scenes stretch to its length. Up to 12 scenes, 90 seconds. Use " +
        "2-4 second scenes so it moves. Returns the video's url to use as media_url.",
      {
        scenes: {
          type: "array",
          items: {
            type: "object",
            properties: {
              video_id: { type: "string", description: "A clip id or /media/... url from this venture" },
              start: { type: "number", description: "Optional: seconds into the clip to start" },
              text: { type: "string", description: "On-screen caption, under 120 characters" },
              seconds: { type: "number", description: "How long the scene lasts (1-15)" },
            },
            required: ["video_id"],
          },
        },
        voiceover_id: { type: "string", description: "Optional id from praxis_make_voiceover" },
      },
      ["scenes"]),
    {
      name: "praxis_look_at_images",
      description:
        "Your eyes. You can't see images yourself, so ALWAYS use this before you use, sort or " +
        "describe an image: Praxis shows up to 8 of this venture's own images (ids or /media/ " +
        "urls, in order) to a vision model and returns what each one shows, any text on it word " +
        "for word, and what's wrong (cut-off text, wrong item counts, AI look). Ask a specific " +
        "question, e.g. 'Which bird is each picture? Do the item counts match my caption?'. " +
        "About 1 cent; 60 a day.",
      category: "conway",
      riskLevel: "safe",
      parameters: {
        type: "object",
        properties: {
          media: { type: "array", items: { type: "string" }, description: "1-8 image ids or /media/ urls" },
          question: { type: "string", description: "What you need to know about them" },
        },
        required: ["media", "question"],
      },
      execute: async (args) => {
        try {
          const media = Array.isArray(args.media) ? args.media.map(String) : [String(args.media)];
          const out = await api.lookAtImages(media, String(args.question));
          return `${out.answer}\n\n(cost ${out.cents} cents)`;
        } catch (err: any) {
          return `Praxis couldn't look: ${err?.message ?? err}`;
        }
      },
    },
    {
      name: "praxis_watch_video",
      description:
        "Your eyes and ears for video. You can't watch or hear footage yourself, so ALWAYS use " +
        "this before you pick a moment, write a hook or caption, or describe a clip: a vision " +
        "model watches AND listens to up to 10 minutes of this venture's own video or fetched " +
        "footage (id or /media/ url; start_seconds into the file) and returns exact quotes with " +
        "timestamps, who says them, what happens, chat reactions, emotion and a 1-10 scroll-stop " +
        "score per moment. Build hooks and captions only from real quotes it reports. Scan a " +
        "long stream in 5-10 minute windows around likely moments. About 2-3 cents per 5 " +
        "minutes; 20 a day.",
      category: "conway",
      riskLevel: "safe",
      parameters: {
        type: "object",
        properties: {
          media: { type: "string", description: "A video id or /media/ url from this venture" },
          question: { type: "string", description: "What you need, e.g. 'What do they shout at the win? Best 30 seconds?'" },
          start_seconds: { type: "number", description: "Seconds into the file to start (default 0)" },
          seconds: { type: "number", description: "How long to watch, 1-600 (default 300)" },
        },
        required: ["media", "question"],
      },
      execute: async (args) => {
        try {
          const body: { media: string; question: string; start_seconds?: number; seconds?: number } = {
            media: String(args.media),
            question: String(args.question),
          };
          if (args.start_seconds !== undefined) body.start_seconds = Number(args.start_seconds);
          if (args.seconds !== undefined) body.seconds = Number(args.seconds);
          const out = await api.watchVideo(body);
          return `${out.answer}\n\n(cost ${out.cents} cents)`;
        } catch (err: any) {
          return `Praxis couldn't watch: ${err?.message ?? err}`;
        }
      },
    },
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
      "Cut a vertical 1080x1920 clip (max 90 seconds) from campaign footage. Widescreen footage " +
        "always fills the frame, never black bars: layout 'fill' (default) centre-crops; 'blur' " +
        "shows the whole picture over a blurred copy (trailers where the sides matter); 'stack' " +
        "puts the streamer's facecam on top and gameplay below (give cam = [x, y, w, h], the " +
        "facecam box as fractions 0-1 of the source frame, e.g. top-right [0.72, 0.02, 0.26, 0.3]; " +
        "check it with praxis_watch_video). The caption is the hook (sits in the safe zone); never " +
        "put labels, disclosures or notes on screen. Use a video url from praxis_fetch_footage " +
        "(/media/...) or a direct https file link. Only use footage the brief allows.",
      {
        source_url: { type: "string", description: "/media/... from praxis_fetch_footage, or an https file link" },
        start: { type: "number", description: "Start, in seconds" },
        end: { type: "number", description: "End, in seconds" },
        caption: { type: "string", description: "On-screen hook, e.g. 'HE HIT THE 1V3 WITH 2 HP'" },
        layout: { type: "string", enum: ["fill", "blur", "stack"], description: "fill (default), blur or stack" },
        cam: {
          type: "array",
          items: { type: "number" },
          description: "For layout stack: facecam box [x, y, w, h] as fractions of the frame",
        },
      },
      ["source_url", "start", "end"]),
    mediaTool(api, "praxis_make_book_interior", "book",
      "Coloring books: turn 40 to 100 of your page images (ids from praxis_make_image, in order) " +
        "into a print-ready Amazon KDP interior PDF: 8.5 x 11 in, 300 dpi, pure black lines, a " +
        "blank back after every page, optional title page. For a guessing-game book give one " +
        "puzzle per page: Praxis typesets a header, up to 4 clues, a line to write the name and " +
        "a page number, plus an answer key at the back (never put text in the art itself). " +
        "Clues and answers must be checked facts. Free. Returns its url and page count; use " +
        "that page count for the cover.",
      {
        page_ids: { type: "array", items: { type: "string" }, description: "Page image ids, in book order" },
        title: { type: "string", description: "Optional title for a 'This book belongs to' first page" },
        intro: { type: "string", description: "Optional 'How to play' page text, under 1,500 characters" },
        puzzles: {
          type: "array",
          description: "Optional, one per page in the same order",
          items: {
            type: "object",
            properties: {
              label: { type: "string", description: "e.g. 'Mystery Bird #12'" },
              note: { type: "string", description: "Short header note, e.g. 'Size: robin-sized'" },
              clues: { type: "array", items: { type: "string" }, description: "1 to 4 short clues, no name" },
              answer_name: { type: "string", description: "The answer, e.g. 'Northern Cardinal'" },
              answer_text: { type: "string", description: "True colors / answer detail for the key, under 320 characters" },
            },
            required: ["label", "clues", "answer_name"],
          },
        },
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
    mediaTool(api, "praxis_make_photo_book", "photobook",
      "Memorial books (Heartbeat at My Feet): lay out a print-ready 10 x 10 in layflat book " +
        "from the owner's own photos (ids Blake imported) and the story you wrote from their " +
        "interview. 24 to 80 pages, even. Layouts: title (pet's name as heading, years or a " +
        "line as text, optional photo), full_photo (photo edge to edge, optional 1-2 line " +
        "caption), photo_text (photo above a passage, optional heading), text (a page of " +
        "story), closing (short last words, optional small photo). Never invent memories. " +
        "Free. Returns the print PDF url, a preview_url proof PDF and any photo warnings: fix " +
        "every warning (use that photo smaller or pick another) before submitting.",
      {
        pages: {
          type: "array",
          description: "The book's pages, in order",
          items: {
            type: "object",
            properties: {
              layout: { type: "string", enum: ["title", "full_photo", "photo_text", "text", "closing"] },
              photo: { type: "string", description: "Owner photo id, when the layout has one" },
              heading: { type: "string", description: "Optional heading; the pet's name on the title page" },
              text: { type: "string", description: "Story text; use new lines between paragraphs" },
            },
            required: ["layout"],
          },
        },
        size: {
          type: "number",
          enum: [10, 11.7, 8.3],
          description: "Square size in inches: 10 for the linen edition (default), 11.7 or 8.3 for the printed-cover edition",
        },
      },
      ["pages"]),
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
