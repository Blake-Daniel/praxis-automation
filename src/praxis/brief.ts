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
const MAX_CHARS = 2500;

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

  const limits = p.daily_post_limit_today;
  if (limits && typeof limits === "object") {
    const parts = Object.entries(limits as Rec).map(([k, v]) => `${k} ${v}`);
    if (parts.length) lines.push(`Draft limits today: ${parts.join(", ")}.`);
  }

  lines.push(
    "Before you plan or sleep, call praxis_check_in for the full playbook (direction, lessons, your files).",
  );
  const brief = lines.join("\n");
  return brief.length > MAX_CHARS ? `${brief.slice(0, MAX_CHARS - 1)}…` : brief;
}
