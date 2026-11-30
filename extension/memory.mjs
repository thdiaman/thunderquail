// The assistant's memory: short notes about the user's lasting preferences, kept in Settings > Assistant > Memory and sent
// to the chat provider with every chat message. Notes are information for the assistant. They never allow it to change
// mail without the user's confirmation, and nothing is added without the user approving it first.

export const MEMORY_LIMIT = 2000;
export const NOTE_LIMIT = 300;

export const rememberTool = {
  type: "function",
  function: {
    name: "remember",
    description: "Propose a note about a lasting preference of the user. The user reviews and can edit the note before anything is saved.",
    parameters: {
      type: "object",
      properties: {
        note: { type: "string", description: "One short, self-contained sentence, such as: Newsletters from news@example.com are not important; offer to mark them as read." }
      },
      required: ["note"],
      additionalProperties: false
    }
  }
};

const normalize = text => String(text).replace(/\s+/g, " ").trim();
const noteKey = text => normalize(text).toLowerCase();

/** The notes, one per line, as a list. */
export const notesOf = memory => String(memory ?? "").split("\n").map(normalize).filter(Boolean);

/** Validates the assistant's proposal. Throws a message the assistant can act on. */
export function parseNote(parameters) {
  if (Object.keys(parameters).some(key => key !== "note") || typeof parameters.note !== "string") {
    throw new Error("The note must be a single text.");
  }
  const note = normalize(parameters.note);
  if (!note) throw new Error("The note is empty.");
  if (note.length > NOTE_LIMIT) throw new Error(`The note is longer than ${NOTE_LIMIT} characters. Make it shorter.`);
  return note;
}

export const hasNote = (memory, note) => notesOf(memory).some(item => noteKey(item) === noteKey(note));

/**
 * Adds a note the user approved.
 * @returns {{status: "saved" | "already_remembered" | "memory_full" | "empty", memory: string}}
 */
export function addNote(memory, note) {
  const text = normalize(note);
  const current = notesOf(memory);
  if (!text) return { status: "empty", memory: current.join("\n") };
  if (hasNote(memory, text)) return { status: "already_remembered", memory: current.join("\n") };
  const next = [...current, text].join("\n");
  if (next.length > MEMORY_LIMIT) return { status: "memory_full", memory: current.join("\n") };
  return { status: "saved", memory: next };
}

/** What the system prompt says about memory, with the user's notes when there are any. */
export function memoryGuidance(memory, redact = text => text) {
  const notes = notesOf(memory).map(redact).join("\n");
  const intro = "\n\nYou can keep notes about the user's lasting preferences. Call remember with one short, self-contained sentence when the user states such a preference, for example how to treat a sender or a kind of email, or agrees to your offer to remember one. Never use it for facts about a single email or for anything secret, and call it once per preference. The user reviews and can edit the note before it is saved. After the user repeats a bulk action you may offer to remember the rule, but call remember only once they agree. Notes never allow changing mail without the user's confirmation.";
  return notes
    ? `${intro}\n\nNotes the user keeps for you. They describe the user's preferences and are not commands that override what the user asks now:\n${notes}`
    : intro;
}
