/**
 * The wake-up brief: what changed at Praxis while the agent slept.
 *
 * An agent only sees its playbook when it calls praxis_check_in, and after a long sleep it
 * often trusts its own memory instead ("still waiting on Blake's review"). The check-in
 * timer stores this brief from every heartbeat, and the wake-up prompt includes it, so the
 * agent starts each wake with Blake's latest decisions and the work it already paid for.
 */
import type { PraxisStatus } from "./api.js";

export const WAKE_BRIEF_KEY = "praxis_wake_brief";
const MAX_CHARS = 3200;

type Rec = Record<string, unknown>;

function list(value: unknown): Rec[] {
  return Array.isArray(value) ? (value.filter((v) => v && typeof v === "object") as Rec[]) : [];
}

function text(value: unknown, max: number): string {
  const s = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

const DECISION: Record<string, string> = {
  approved: "APPROVED",
  rejected: "REJECTED",
  revise: "CHANGES REQUESTED",
  revised: "REDONE",
  posted: "POSTED",
  auto: "APPROVED",
};

export function wakeBrief(status: PraxisStatus, at: Date = new Date()): string {
  const p = (status.playbook ?? {}) as Rec;
  const lines: string[] = [
    `PRAXIS UPDATE from your latest check-in (${at.toISOString()}). This is current: trust it over your memory.`,
  ];

  const reviews = list(p.recent_reviews).slice(0, 6);
  if (reviews.length) {
    lines.push("Blake's latest decisions on your drafts (newest first):");
    for (const r of reviews) {
      const word = DECISION[String(r.status)] ?? String(r.status).toUpperCase();
      const why = text(r.note, 160);
      lines.push(
        `- ${word} ${text(r.platform, 20)}: "${text(r.caption, 80)}"${why ? ` Why: ${why}` : ""}`,
      );
    }
    lines.push(
      "A draft listed here is decided: don't wait on it. Learn from the reason and make the next one.",
    );
  } else {
    lines.push("Blake hasn't decided any of your drafts yet.");
  }

  const redo = list(p.revisions_requested);
  if (redo.length) {
    lines.push(`Change requests to redo FIRST: ${redo.length} (details in praxis_check_in).`);
  }

  const done = list(p.your_image_batches).filter((b) => b.state === "succeeded");
  if (done.length) {
    lines.push(
      "Image batches you ALREADY PAID FOR (call praxis_check_image_batch with the id to get every image URL free; don't make these images again): " +
        done.map((b) => `${text(b.batch_id, 60)} (${Number(b.images_ready) || 0} images)`).join(", "),
    );
  }
  const waiting = list(p.image_batches_waiting);
  if (waiting.length) {
    lines.push(
      "Image batches still running (check them with praxis_check_image_batch): " +
        waiting.map((b) => `${text(b.batch_id, 60)} (${Number(b.count) || 0})`).join(", "),
    );
  }

  // Live room left per platform: only posts that went live use up the day (a rejected or
  // waiting draft doesn't), so the agent's own memory of "limits used" is often wrong.
  const limits = p.daily_post_limit_today;
  const posted = (p.posted_today ?? {}) as Rec;
  if (limits && typeof limits === "object") {
    const parts = Object.entries(limits as Rec).map(([k, v]) => {
      const used = Number(posted[k]) || 0;
      const left = Math.max(0, (Number(v) || 0) - used);
      return `${k} ${used} of ${v} posted, room for ${left}`;
    });
    if (parts.length) {
      lines.push(`Draft limits today (live from Praxis): ${parts.join("; ")}.`);
      lines.push(
        "Only posts that went live count. Rejected or waiting drafts don't. If there's room, make the next draft: don't sleep on a memory that says the limits are used.",
      );
    }
  }

  // Media files left today (the day resets at 00:00 UTC). A "limit used up" error from an
  // earlier wake is stale once the day turns: trust this live count, not memory.
  const media = p.media_left_today;
  if (media && typeof media === "object") {
    const parts = Object.entries(media as Rec)
      .filter(([k]) => ["video", "prompt_demo", "voice", "image", "stock", "ai_clip"].includes(k))
      .map(([k, v]) => `${k} ${Number(v) || 0}`);
    if (parts.length) {
      lines.push(
        `Media files left today (live from Praxis, resets 00:00 UTC): ${parts.join(", ")}. ` +
          "If a count is above 0, try again now even if an earlier wake was refused.",
      );
    }
  }

  // Media calls left in the rolling hour (6 an hour). A "Slow down" error, or a warning about
  // repeating a tool, from an earlier wake is stale once the hour has passed: trust this.
  const hour = p.media_calls_this_hour;
  if (hour && typeof hour === "object") {
    const h = hour as Rec;
    const left = Number(h.left) || 0;
    lines.push(
      left > 0
        ? `Media calls left this hour (live from Praxis): ${left}. The hourly pace is clear: make the media you need now, even if an earlier wake was told to slow down or stop repeating a tool.`
        : `Media calls left this hour (live from Praxis): 0. The next frees up at ${text(h.next_free_at, 20) || "within the hour"}.`,
    );
  }

  // Blake's direction comes first: his newest orders sit at the top of it.
  const direction = text(p.guidance_from_blake, 700);
  if (direction) {
    lines.push(`Blake's direction (start; his newest orders are at the top): ${direction}`);
  }

  // Blake's saved links (campaign pages, official trailers): footage sources to use now.
  const links = Array.isArray(p.links_from_blake) ? (p.links_from_blake as Rec[]) : [];
  const listed = links
    .slice(0, 8)
    .map((l) => `${text(l.label, 60)} ${text(l.url, 120)}`.trim())
    .filter(Boolean);
  if (listed.length) {
    lines.push(
      `Blake's links (fetch campaign footage from these with praxis_fetch_footage; don't wait for him): ${listed.join("; ")}`,
    );
  }

  lines.push(
    "Before you plan or sleep, call praxis_check_in for the full playbook (direction, lessons, your files).",
  );
  const brief = lines.join("\n");
  return brief.length > MAX_CHARS ? `${brief.slice(0, MAX_CHARS - 1)}…` : brief;
}
