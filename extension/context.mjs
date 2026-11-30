// What the assistant is sent with each message, kept small so that answers stay fast, without hiding anything the user
// needs. This is about size only. What the user approves sharing is decided elsewhere (the sharing approvals), and nothing
// here changes it.
//
// The rules: send the essentials every time (system prompt, memory, the question, the attached email, a few recent turns),
// and let the model pull big things (such as the email list) with a tool when it needs them.

export const DEFAULT_HISTORY_TURNS = 6;
export const MAX_HISTORY_TURNS = 20;
export const CONTEXT_BUDGET = 40_000;
export const MIN_BUDGET = 8_000;
export const OLD_ANSWER_LIMIT = 600;
const RETRY_MIN_SIZE = 12_000;
const TOOL_RESULT_FLOOR = 4_000;
const SHORTENED = "… [shortened]";

/** The "earlier exchanges" setting, as a whole number from 0 to 20. */
export function historyTurnsFrom(value) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number) ? Math.min(MAX_HISTORY_TURNS, Math.max(0, number)) : DEFAULT_HISTORY_TURNS;
}

export const messageSize = message =>
  String(message?.content ?? "").length + (message?.tool_calls ? JSON.stringify(message.tool_calls).length : 0);
export const messagesSize = messages => messages.reduce((total, message) => total + messageSize(message), 0);

export function shorten(content, limit) {
  return typeof content === "string" && content.length > limit ? `${content.slice(0, limit)}${SHORTENED}` : content;
}

/** A question and the messages that answer it. */
export function exchangesOf(messages) {
  const exchanges = [];
  for (const message of messages) {
    if (message.role === "user" || !exchanges.length) exchanges.push([]);
    exchanges.at(-1).push(message);
  }
  return exchanges;
}

/**
 * The last `turns` exchanges of the chat. Older answers are shortened, and the newest one stays whole, because the user
 * may be about to ask about it.
 */
export function windowHistory(history, turns, answerLimit = OLD_ANSWER_LIMIT) {
  const kept = turns > 0 ? exchangesOf(history).slice(-turns) : [];
  return kept.flatMap((exchange, index) => exchange.map(message =>
    message.role === "assistant" && index < kept.length - 1 ? { ...message, content: shorten(message.content, answerLimit) } : message));
}

/**
 * Builds the messages to send and keeps them within `limit` characters. What goes first: the oldest earlier exchanges,
 * then older tool results (shortened), then the largest tool result takes what is left. The system prompt, the question
 * and the latest exchange with tools are never dropped.
 * @param {{system: object, history?: object[], user: object, rounds?: object[]}} parts `rounds` are the tool-call messages
 *   of the current turn.
 */
export function fitContext({ system, history = [], user, rounds = [] }, limit = CONTEXT_BUDGET) {
  let exchanges = exchangesOf(history);
  const tools = rounds.map(message => ({ ...message }));
  const total = () => messageSize(system) + messagesSize(exchanges.flat()) + messageSize(user) + messagesSize(tools);
  let droppedExchanges = 0;
  let shortenedResults = 0;
  while (total() > limit && exchanges.length) {
    exchanges = exchanges.slice(1);
    droppedExchanges++;
  }
  for (const message of tools) {
    if (total() <= limit) break;
    if (message.role === "tool" && messageSize(message) > TOOL_RESULT_FLOOR) {
      message.content = shorten(message.content, TOOL_RESULT_FLOOR);
      shortenedResults++;
    }
  }
  if (total() > limit) {
    const results = tools.filter(message => message.role === "tool");
    const largest = results.sort((a, b) => messageSize(b) - messageSize(a))[0];
    if (largest) {
      largest.content = shorten(largest.content, Math.max(1_000, messageSize(largest) - (total() - limit) - SHORTENED.length));
      shortenedResults++;
    }
  }
  return {
    messages: [system, ...exchanges.flat(), user, ...tools],
    size: total(), limit, droppedExchanges, shortenedResults,
    breakdown: {
      system: messageSize(system), history: messagesSize(exchanges.flat()), question: messageSize(user), toolResults: messagesSize(tools)
    }
  };
}

/**
 * Sends the fitted messages with `call(messages)`. If the provider refuses a large request (HTTP 400 or 413), it tries
 * again with a context about half as big, up to twice.
 * @returns {Promise<{result: any, limit: number}>} the result, and the limit to keep using for later calls
 */
export async function sendFitted(parts, { limit = CONTEXT_BUDGET, call, canRetry = () => true, onAttempt = () => {}, onRetry = () => {} }) {
  for (let attempt = 0; ; attempt++) {
    const fitted = fitContext(parts, limit);
    onAttempt(fitted, attempt);
    try {
      return { result: await call(fitted.messages), limit };
    } catch (error) {
      if (![400, 413].includes(error?.status) || attempt >= 2 || fitted.size < RETRY_MIN_SIZE || !canRetry()) throw error;
      const next = Math.max(MIN_BUDGET, Math.floor(fitted.size / 2));
      if (next >= fitted.size) throw error;
      onRetry({ status: error.status, size: fitted.size, limit: next });
      limit = next;
    }
  }
}
