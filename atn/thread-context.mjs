import { politeMap, politeYield } from "./polite.mjs";
import { mailIdentity } from "./privacy.mjs";

const CANDIDATE_LIMIT = 48;
const CONTEXT_LIMIT = 24;
const normalizeSubject = subject => (subject ?? "").replace(/^\s*(?:(?:re|fwd?|απ|πρβ)\s*:\s*)+/i, "").trim();

async function referencesOf(message, signal) {
  try {
    const headers = browser.messages.getHeaders ? await browser.messages.getHeaders(message.id)
      : (await browser.messages.getFull(message.id)).headers;
    signal?.throwIfAborted();
    return [...(headers.references ?? []), ...(headers["in-reply-to"] ?? [])].flatMap(value =>
      [...value.matchAll(/<([^<>]+)>/g)].map(match => mailIdentity(match[1])).filter(Boolean));
  } catch (error) {
    signal?.throwIfAborted();
    return [];
  }
}

async function subjectMatches(folderId, subject, signal) {
  if (!subject) return [];
  const matches = [];
  let page = await browser.messages.query({ folderId, subject, messagesPerPage: CANDIDATE_LIMIT });
  try {
    while (page) {
      signal?.throwIfAborted();
      matches.push(...page.messages);
      if (!page.id || matches.length >= CANDIDATE_LIMIT) break;
      await politeYield(signal);
      page = await browser.messages.continueList(page.id);
    }
    return matches.slice(0, CANDIDATE_LIMIT)
      .filter(message => normalizeSubject(message.subject).toLowerCase() === subject.toLowerCase());
  } finally {
    if (page?.id) await browser.messages.abortList(page.id).catch(() => {});
  }
}

async function messageWithHeader(folderId, headerMessageId, signal) {
  const page = await browser.messages.query({ folderId, headerMessageId, messagesPerPage: 1 });
  if (page.id) await browser.messages.abortList(page.id).catch(() => {});
  signal?.throwIfAborted();
  return page.messages[0];
}

export async function getThread(messageId, includeHeaderIds, signal) {
  const selected = await browser.messages.get(messageId);
  const identity = mailIdentity(selected.headerMessageId);
  if (!selected.folder?.id || !identity) {
    return { ids: [messageId], total: 1, ...(includeHeaderIds && { headerIds: identity ? [identity] : [] }) };
  }

  const folderId = selected.folder.id;
  const references = await referencesOf(selected, signal);
  const [sameSubject, ancestors] = await Promise.all([
    subjectMatches(folderId, normalizeSubject(selected.subject), signal),
    politeMap([...new Set(references)].slice(-CONTEXT_LIMIT), 3,
      headerId => messageWithHeader(folderId, headerId, signal), signal)
  ]);
  const candidates = new Map([...sameSubject, ...ancestors.filter(Boolean)].map(message => [message.id, message]));
  candidates.delete(messageId);
  const pending = await politeMap([...candidates.values()], 3, async message => ({
    message,
    identity: mailIdentity(message.headerMessageId),
    references: await referencesOf(message, signal)
  }), signal);

  // Follow links through a common ancestor, including an ancestor no longer in this folder.
  const linked = new Set([identity, ...references]);
  const matched = [selected];
  let previousSize;
  do {
    previousSize = linked.size;
    for (const candidate of pending) {
      if (!candidate.identity || !candidates.has(candidate.message.id)) continue;
      if (!linked.has(candidate.identity) && !candidate.references.some(ref => linked.has(ref))) continue;
      matched.push(candidate.message);
      candidates.delete(candidate.message.id);
      linked.add(candidate.identity);
      candidate.references.forEach(ref => linked.add(ref));
    }
  } while (linked.size > previousSize);

  const latest = matched.slice(1).sort((a, b) => Number(new Date(b.date)) - Number(new Date(a.date)));
  return {
    ids: [messageId, ...latest.slice(0, CONTEXT_LIMIT - 1).map(message => message.id)],
    total: matched.length,
    ...(includeHeaderIds && { headerIds: matched.map(message => message.headerMessageId) })
  };
}
