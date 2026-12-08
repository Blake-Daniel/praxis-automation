import { describe, expect, it } from "vitest";
import { transformMessagesForAnthropic } from "../conway/inference.js";
import type { ChatMessage } from "../types.js";

const call = (id: string, name: string) => ({
  id,
  type: "function" as const,
  function: { name, arguments: "{}" },
});

function checkPairing(messages: Array<Record<string, unknown>>): void {
  messages.forEach((msg, i) => {
    const blocks = msg.content as Array<Record<string, unknown>>;
    for (const b of blocks) {
      if (b.type === "text") expect(String(b.text).trim()).not.toBe("");
    }
    if (i > 0) expect(msg.role).not.toBe(messages[i - 1].role);
    if (msg.role !== "assistant") return;
    const ids = blocks.filter((b) => b.type === "tool_use").map((b) => b.id);
    if (ids.length === 0) return;
    const next = messages[i + 1];
    expect(next.role).toBe("user");
    const lead = (next.content as Array<Record<string, unknown>>).slice(0, ids.length);
    expect(lead.map((b) => b.type)).toEqual(ids.map(() => "tool_result"));
    expect(lead.map((b) => b.tool_use_id)).toEqual(ids);
  });
}

describe("transformMessagesForAnthropic", () => {
  it("puts tool results straight after the tool calls when a status note lands between them", () => {
    const messages: ChatMessage[] = [
      { role: "system", content: "You are an automaton." },
      { role: "user", content: "Wake up." },
      { role: "assistant", content: "", tool_calls: [call("t1", "check_credits"), call("t2", "praxis_status")] },
      { role: "user", content: "Status: credits $20.00." },
      { role: "tool", tool_call_id: "t1", content: "2000" },
      { role: "tool", tool_call_id: "t2", content: "{\"tier\":\"normal\"}" },
      { role: "assistant", content: "Planning next steps." },
    ] as ChatMessage[];
    const { system, messages: out } = transformMessagesForAnthropic(messages);
    expect(system).toBe("You are an automaton.");
    checkPairing(out);
    const results = out[2].content as Array<Record<string, unknown>>;
    expect(results.map((b) => b.type)).toEqual(["tool_result", "tool_result", "text"]);
    expect(results[2].text).toBe("Status: credits $20.00.");
  });

  it("answers a tool call whose result was lost and drops empty text", () => {
    const messages = [
      { role: "user", content: "Wake up." },
      { role: "assistant", content: "", tool_calls: [call("a", "exec"), call("b", "exec")] },
      { role: "tool", tool_call_id: "a", content: "ok" },
      { role: "user", content: "" },
      { role: "assistant", content: "", tool_calls: [call("c", "exec")] },
    ] as ChatMessage[];
    const { messages: out } = transformMessagesForAnthropic(messages);
    checkPairing(out);
    expect(out[out.length - 1].role).toBe("user");
  });

  it("turns a tool result with no matching call into text", () => {
    const messages = [
      { role: "user", content: "Hi" },
      { role: "tool", tool_call_id: "ghost", content: "late" },
    ] as ChatMessage[];
    const { messages: out } = transformMessagesForAnthropic(messages);
    checkPairing(out);
    const blocks = out[0].content as Array<Record<string, unknown>>;
    expect(blocks.every((b) => b.type === "text")).toBe(true);
  });

  it("never ends on an assistant message, since current models refuse prefill", () => {
    const messages = [
      { role: "user", content: "Wake up." },
      { role: "assistant", content: "I'll think about the campaign first." },
    ] as ChatMessage[];
    const { messages: out } = transformMessagesForAnthropic(messages);
    checkPairing(out);
    expect(out.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(out[2].content).toEqual([{ type: "text", text: "Continue." }]);
  });
});
