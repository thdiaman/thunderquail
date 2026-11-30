// Thunderbird runs every mail API call (queries, message bodies, searches) on its own main thread, which is also the
// thread that handles the user's clicks. Long runs of calls make Thunderbird feel slow. The extension's loops therefore
// work in small pieces and call politeYield() between them. While the user is clicking through emails the pauses grow,
// so the assistant's background work gives way to the user's own work.
const QUIET_MS = 400;
const POLL_MS = 60;
const MAX_WAIT_MS = 2500;

let activeUntil = 0;

/** Call when the user does something in Thunderbird, such as selecting another email. */
export function noteUserActivity(now = Date.now()) {
  activeUntil = now + QUIET_MS;
}

/** True while the user has recently been working in Thunderbird. */
export const userIsActive = (now = Date.now()) => now < activeUntil;

/**
 * Lets Thunderbird handle its own events. Waits a moment while the user is active, but never longer than
 * MAX_WAIT_MS in one call, so a busy user slows the assistant down without stopping it.
 */
export async function politeYield(signal) {
  const started = Date.now();
  do {
    signal?.throwIfAborted();
    await new Promise(resolve => setTimeout(resolve, userIsActive() ? POLL_MS : 0));
  } while (userIsActive() && Date.now() - started < MAX_WAIT_MS);
}

/** Runs `task` over `items` with at most `limit` at a time, yielding to Thunderbird between starts. */
export async function politeMap(items, limit, task, signal) {
  const results = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const index = next++;
      await politeYield(signal);
      results[index] = await task(items[index], index);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** For tests. */
export function resetUserActivity() {
  activeUntil = 0;
}
