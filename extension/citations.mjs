// Turns citations such as [12] or [Mail 12] in a rendered reply into links that open the cited email.
const CITATION = /\[(?:Mail\s+)?(\d{1,5})\]/g;
const HAS_CITATION = /\[(?:Mail\s+)?\d{1,5}\]/;
const SKIPPED = new Set(["A", "CODE", "PRE"]);

/** Finds the numbers cited in a text, in order of first appearance. */
export function citedNumbers(text) {
  return [...new Set([...String(text).matchAll(CITATION)].map(match => Number(match[1])))];
}

/**
 * @param {HTMLElement} root a rendered reply
 * @param {(number: number, cited: string) => ({title?: string, open: () => void} | null | undefined)} resolve
 *   returns the target of a citation, or nothing to leave it as text
 */
export function linkCitations(root, resolve) {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
    acceptNode: node => {
      for (let parent = node.parentElement; parent && parent !== root; parent = parent.parentElement) {
        if (SKIPPED.has(parent.tagName)) return NodeFilter.FILTER_REJECT;
      }
      return HAS_CITATION.test(node.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
    }
  });
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const fragment = root.ownerDocument.createDocumentFragment();
    let last = 0;
    for (const match of node.data.matchAll(CITATION)) {
      const target = resolve(Number(match[1]), match[0]);
      if (!target) continue;
      fragment.append(node.data.slice(last, match.index));
      const link = root.ownerDocument.createElement("a");
      link.className = "citation";
      link.href = "#";
      link.textContent = match[1];
      if (target.title) link.title = target.title;
      link.addEventListener("click", event => {
        event.preventDefault();
        target.open();
      });
      fragment.append(link);
      last = match.index + match[0].length;
    }
    if (!last) continue;
    fragment.append(node.data.slice(last));
    node.replaceWith(fragment);
  }
}
