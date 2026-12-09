// A compact, scrollable list of emails. Each email is a link that opens it in Thunderbird. The list always holds
// every email, so the numbers the assistant cites and the emails an action changes are all visible and scrollable.
import { senderName } from "./listed-mail.mjs";

const whenText = value => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? String(value ?? "")
    : date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

/**
 * @param {object[]} rows emails with subject, from, date, unread, folder and either id or headerMessageId
 * @param {{numbered?: boolean, open: (row: object) => void}} options `open` runs when a link is activated
 * @returns {{element: HTMLElement, setRead: (number: number, read: boolean) => void, setArchived: (number: number) => void, rowElement: (number: number) => HTMLElement | undefined}}
 */
export function createMailList(rows, { numbered = true, open } = {}) {
  const list = document.createElement("ol");
  list.className = "mail-list";
  list.setAttribute("aria-label", `${rows.length} ${rows.length === 1 ? "email" : "emails"}`);
  const elements = new Map();
  for (const [index, row] of rows.entries()) {
    const number = index + 1;
    const item = document.createElement("li");
    item.className = "mail-row";
    item.dataset.n = String(number);
    item.classList.toggle("is-unread", Boolean(row.unread));
    if (numbered) {
      const badge = document.createElement("span");
      badge.className = "mail-n";
      badge.textContent = String(number);
      item.append(badge);
    }
    const text = document.createElement("span");
    text.className = "mail-text";
    const link = document.createElement("a");
    link.className = "mail-subject";
    link.href = "#";
    link.textContent = row.subject || "(no subject)";
    link.title = `${row.subject || "(no subject)"}\n${row.from ?? ""}\nOpen in Thunderbird`;
    link.addEventListener("click", event => {
      event.preventDefault();
      open?.(row);
    });
    const meta = document.createElement("span");
    meta.className = "mail-meta";
    meta.textContent = [senderName(row.from), row.date && whenText(row.date), row.folder].filter(Boolean).join(" · ");
    text.append(link, meta);
    item.append(text);
    list.append(item);
    elements.set(number, item);
  }
  return {
    element: list,
    rowElement: number => elements.get(number),
    setArchived(number) {
      const item = elements.get(number);
      if (!item) return;
      item.classList.remove("is-unread");
      const link = item.querySelector(".mail-subject");
      link.removeAttribute("href");
      link.title = "Archived";
      item.querySelector(".mail-meta").textContent = "Archived";
    },
    setRead(number, read) {
      elements.get(number)?.classList.toggle("is-unread", !read);
    }
  };
}
