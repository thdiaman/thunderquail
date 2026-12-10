// The numbered email list the user sees (What's new). The assistant can read it only after the user approves sharing it,
// and can change emails from it only after the user confirms exactly which emails will change.
//
// One rule runs through all of it: the list on screen, the numbers the assistant cites, and the emails an action changes
// are the same emails. Nothing is hidden behind a "show more", and an action never touches an email the user was not shown.

const SUBJECT_LIMIT = 120;
const SENDER_LIMIT = 60;
export const PAGE_CHARS = 28_000;

export const readListedTool = {
  type: "function",
  function: {
    name: "read_listed_emails",
    description: "Read the numbered email list on the user's screen: the subject, sender, date and folder of each email, without any email text. The first time, the user is asked to approve sharing it. A long list comes in pages: use from to continue where the last page ended.",
    parameters: {
      type: "object",
      properties: {
        from: { type: "integer", description: "The list number to start from. Leave out for the first page." }
      },
      additionalProperties: false
    }
  }
};

export const markListedTool = {
  type: "function",
  function: {
    name: "mark_listed_mail",
    description: "Mark emails from the numbered list on the user's screen as read or unread, only when the user asked for it. Give every number you intend to change, never a sample, or set all to true for the whole list. The user sees and confirms exactly those emails before anything changes.",
    parameters: {
      type: "object",
      properties: {
        numbers: { type: "array", items: { type: "integer" }, description: "The list numbers, as shown in square brackets, of every email to change." },
        all: { type: "boolean", description: "True to change every email in the list." },
        read: { type: "boolean", description: "True to mark as read, false to mark as unread." }
      },
      required: ["read"],
      additionalProperties: false
    }
  }
};

export const archiveListedTool = {
  type: "function",
  function: {
    name: "archive_listed_mail",
    description: "Archive emails from the active numbered list using Thunderbird's archive settings. Use only for an explicit archive request. The user confirms the exact emails.",
    parameters: {
      type: "object",
      properties: {
        numbers: { type: "array", items: { type: "integer" }, description: "The exact numbers of the emails to archive." },
        all: { type: "boolean", description: "True only if the user asks to archive the whole list." }
      },
      additionalProperties: false
    }
  }
};

const shorten = (text, limit) => text.length > limit ? `${text.slice(0, limit - 1)}…` : text;

export const senderName = from => String(from ?? "").replace(/\s*<[^>]*>\s*$/, "").trim() || String(from ?? "");

/** "[12] Subject · Sender · date · folder", as the assistant reads the list. */
export function listedRowText(row, number, redact = text => text) {
  const date = new Date(row.date);
  const when = Number.isNaN(date.getTime()) ? "" : date.toISOString().slice(0, 16).replace("T", " ");
  const location = row.archived ? "" : row.location || row.folder;
  const folder = location ? ` · folder: ${redact(location)}` : "";
  const state = row.archived ? " · archived" : row.unread ? " · unread" : "";
  return `[${number}] ${redact(shorten(row.subject || "(no subject)", SUBJECT_LIMIT))} · ${redact(shorten(senderName(row.from), SENDER_LIMIT))}${when ? ` · ${when}` : ""}${folder}${state}`;
}

/**
 * The text the assistant is given once the user approves. Emails excluded with "Never share", and emails without a
 * stable ID (which cannot be checked against the exclusions), are left out. They keep their numbers.
 * @returns {{text: string, count: number, omitted: number, lines: {number: number, text: string}[]}}
 */
export function listedText(rows, { excluded = new Map(), redact } = {}) {
  const lines = [];
  let omitted = 0;
  for (const [index, row] of rows.entries()) {
    if (!row.identity || excluded.has(row.identity)) omitted++;
    else lines.push({ number: index + 1, text: listedRowText(row, index + 1, redact) });
  }
  return { text: lines.map(line => line.text).join("\n"), count: lines.length, omitted, lines };
}

/**
 * One page of the list, so that a list of thousands of emails never makes one huge message. A page starts at list number
 * `from` and holds as many lines as fit in `maxChars` (at least one).
 * @returns {{text: string, from: number, to: number, count: number, nextFrom?: number}}
 */
export function listedPage(lines, from = 1, maxChars = PAGE_CHARS) {
  const rest = lines.filter(line => line.number >= from);
  const page = [];
  let size = 0;
  for (const line of rest) {
    if (page.length && size + line.text.length + 1 > maxChars) break;
    page.push(line);
    size += line.text.length + 1;
  }
  const next = rest[page.length];
  return {
    text: page.map(line => line.text).join("\n"), count: page.length,
    from: page[0]?.number ?? from, to: page.at(-1)?.number ?? from, ...(next && { nextFrom: next.number })
  };
}

/** "1–5, 8, 10–12" for a sorted list of numbers. */
export function compressNumbers(numbers) {
  const parts = [];
  for (let index = 0; index < numbers.length;) {
    let end = index;
    while (end + 1 < numbers.length && numbers[end + 1] === numbers[end] + 1) end++;
    parts.push(end === index ? `${numbers[index]}` : end === index + 1 ? `${numbers[index]}, ${numbers[end]}` : `${numbers[index]}–${numbers[end]}`);
    index = end + 1;
  }
  return parts.join(", ");
}

export function listedReplyTargets(question, rows) {
  const quotes = /"([^"\n]+)"|“([^”\n]+)”|«([^»\n]+)»/g;
  const intent = question.replace(quotes, "");
  if (!/\b(?:(?:draft|write|prepare)\b[^.!?\n]*\b(?:reply|response)|reply\s+to)\b/i.test(intent)) return [];
  const reference = /\breply\s+to\s+(?:(?:email|message)\s+)?\[(\d+)\]/i.exec(intent);
  if (reference) {
    const number = Number(reference[1]);
    return rows[number - 1] ? [{ row: rows[number - 1], number }] : [];
  }
  const normalize = subject => subject.replace(/^\s*(?:(?:re|fwd?)\s*:\s*)+/i, "").trim().toLowerCase();
  const subjects = [...question.matchAll(quotes)]
    .map(match => normalize(match[1] ?? match[2] ?? match[3]));
  return subjects.length ? rows.flatMap((row, index) =>
    row.subject && subjects.includes(normalize(row.subject)) ? [{ row, number: index + 1 }] : []) : [];
}

/**
 * Validates the assistant's request to change emails.
 * @returns {{numbers: number[], read: boolean}} the list numbers to change, ascending and without duplicates
 */
export function parseMarkArguments(parameters, count) {
  if (Object.keys(parameters).some(key => !["numbers", "all", "read"].includes(key))) {
    throw new Error("The chat model supplied unexpected arguments for changing emails.");
  }
  if (typeof parameters.read !== "boolean") {
    throw new Error("The chat model did not say whether to mark the emails as read or unread.");
  }
  return { numbers: parseListedTargets(parameters, count), read: parameters.read };
}

export function parseListedTargets({ numbers: given, all }, count) {
  if (!count) throw new Error("There is no email list on screen to change.");
  if ((all !== undefined && typeof all !== "boolean") || (given !== undefined && !Array.isArray(given))) {
    throw new Error("The chat model supplied invalid email numbers.");
  }
  if (all && given !== undefined) throw new Error("The chat model must give either email numbers or all, not both.");
  if (all) return Array.from({ length: count }, (_, index) => index + 1);
  if (!given?.length) throw new Error("The chat model did not say which emails to change.");
  if (given.some(number => !Number.isInteger(number) || number < 1 || number > count)) {
    throw new Error(`The chat model chose emails that are not in the list of ${count}.`);
  }
  return [...new Set(given)].sort((a, b) => a - b);
}

/**
 * What the confirmation shows. It names every email that will change, with the same numbers as the list.
 * @returns {{targets: object[], description: string, warning: string}}
 */
export function describeMarkAction(rows, numbers, read, redact = text => text) {
  const targets = numbers.map(number => ({ number, row: rows[number - 1] })).filter(({ row }) => row.unread === read);
  const verb = read ? "read" : "unread";
  const alreadyDone = numbers.length - targets.length;
  const lines = targets.map(({ number, row }) => `• ${listedRowText(row, number, redact).replace(/ · unread$/, "")}`);
  return {
    targets,
    description: targets.length
      ? `Mark ${targets.length} ${targets.length === 1 ? "email" : "emails"} as ${verb}:\n${lines.join("\n")}`
      : `All ${numbers.length} of these emails are already ${verb}.`,
    warning: numbers.length === rows.length ? "" : `This changes ${targets.length} of the ${rows.length} listed emails (${compressNumbers(targets.map(({ number }) => number))}).${alreadyDone ? ` ${alreadyDone} already ${read ? "read" : "unread"} ${alreadyDone === 1 ? "was" : "were"} left alone.` : ""}`
  };
}
