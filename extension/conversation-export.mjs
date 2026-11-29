// Plain-text and Markdown versions of what is in the chat, for the copy and save actions.

const dateText = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value ?? "") : date.toLocaleString();
};

/** One line per email: "[1] Subject · Sender · Date". Used by the Copy list action. */
export function rowsToText(rows, { numbered = true } = {}) {
  return rows.map((row, index) => {
    const parts = [row.unread && "Unread", row.from, row.date && dateText(row.date), row.folder].filter(Boolean);
    return `${numbered ? `[${index + 1}] ` : ""}${row.subject || "(no subject)"}${parts.length ? ` · ${parts.join(" · ")}` : ""}`;
  }).join("\n");
}

/**
 * Reads the chat from the page. `raw` (the model's Markdown) is used when a reply kept it, so that copying
 * returns the text the model wrote and not what the browser rendered.
 * @returns {{role: "user" | "assistant", text: string}[]}
 */
export function collectTurns(transcript) {
  return [...transcript.querySelectorAll(":scope > .user-turn, :scope > .assistant-turn")].map(turn => {
    const body = turn.querySelector(".message-body") ?? turn;
    return { role: turn.classList.contains("user-turn") ? "user" : "assistant",
      text: (body.dataset.raw ?? body.innerText ?? body.textContent ?? "").trim() };
  }).filter(turn => turn.text);
}

export const conversationText = turns => turns
  .map(turn => `${turn.role === "user" ? "You" : "ThunderQuail"}:\n${turn.text}`).join("\n\n");

export function conversationMarkdown(turns, date = new Date()) {
  const body = turns.map(turn => `### ${turn.role === "user" ? "You" : "ThunderQuail"}\n\n${turn.text}`).join("\n\n");
  return `# ThunderQuail conversation\n\n_${date.toLocaleString()}_\n\n${body}\n`;
}

export function conversationFileName(date = new Date()) {
  const pad = number => String(number).padStart(2, "0");
  return `thunderquail-conversation-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}.md`;
}
