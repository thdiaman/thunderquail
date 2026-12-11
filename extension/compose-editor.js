(() => {
  if (globalThis.thunderQuailComposeLoaded) {
    return;
  }
  globalThis.thunderQuailComposeLoaded = true;
  let snapshot;

  const protectedContent = ".moz-signature, .moz-cite-prefix, blockquote[type='cite'], blockquote[cite], .moz-forward-container, .moz-forwarded-message-header";

  function protectedNodes(body) {
    // Thunderbird uses a span after the attribution for plain-text quotations.
    const nodes = [...body.querySelectorAll(`${protectedContent}, .moz-cite-prefix + span`)]
      .filter(node => node.matches(protectedContent) ||
        (node.style.whiteSpace === "pre-wrap" && node.style.display === "block"));
    return nodes.filter(node => !nodes.some(parent => parent !== node && parent.contains(node)));
  }

  function draftSections(body, protectedItems) {
    const sections = [];
    let tail = document.createRange();
    tail.selectNodeContents(body);
    for (const node of protectedItems) {
      const before = tail.cloneRange();
      before.setEndBefore(node);
      sections.push(before);
      tail.setStartAfter(node);
    }
    return [...sections, tail];
  }

  function sectionText(range) {
    const fragment = range.cloneContents();
    for (const block of fragment.querySelectorAll("br, div, p, pre, li, tr, h1, h2, h3, h4, h5, h6")) {
      block.after(document.createTextNode("\n"));
    }
    return fragment.textContent.trim();
  }

  // Store positions as nodes and offsets so a live Range cannot silently move the target.
  const boundaries = range => range && {
    start: range.startContainer, startOffset: range.startOffset, end: range.endContainer, endOffset: range.endOffset
  };

  function capture() {
    const body = document.body;
    const protectedItems = protectedNodes(body);
    const sections = draftSections(body, protectedItems);
    const authored = sections.map(range => ({ range, text: sectionText(range) })).filter(({ text }) => text);
    const selection = document.getSelection();
    const range = selection?.rangeCount === 1 ? selection.getRangeAt(0) : null;
    const withinBody = range && body.contains(range.commonAncestorContainer);
    const selectionBlocked = withinBody && !range.collapsed && protectedItems.some(node => range.intersectsNode(node));
    const selected = withinBody && !range.collapsed && !selectionBlocked ? selection.toString() : "";
    const atCursor = withinBody && !protectedItems.some(node => node.contains(range.endContainer));
    const insertion = atCursor ? range.cloneRange() : (authored[0]?.range ?? sections[0]).cloneRange();
    insertion.collapse(!atCursor && !authored.length);
    const onlyDraft = authored.length === 1 ? authored[0] : null;
    const id = Array.from(crypto.getRandomValues(new Uint32Array(4))).join("-");
    const context = {
      id, selected, text: onlyDraft?.text ?? "", bodyBlocked: authored.length > 1, selectionBlocked: Boolean(selectionBlocked),
      insertionAtCursor: Boolean(atCursor)
    };
    snapshot = {
      body, html: body.innerHTML, context, selection: selected ? boundaries(range) : null,
      draft: boundaries(insertion), wholeDraft: boundaries(onlyDraft?.range)
    };
    return context;
  }

  function snapshotIsCurrent(id) {
    return snapshot?.context.id === id && snapshot.body === document.body && snapshot.html === document.body.innerHTML;
  }

  function apply({ id, mode, text }) {
    const body = document.body;
    if (!snapshotIsCurrent(id)) {
      return { error: "The draft changed. Refresh the draft text and generate a new preview." };
    }
    const range = document.createRange();
    if (mode === "reply") {
      range.selectNodeContents(body);
      range.collapse(true);
      if (body.innerText.trim()) text += "\n\n";
    } else {
      const target = { selection: snapshot.selection, draft: snapshot.draft, body: snapshot.wholeDraft }[mode];
      if (!target || !body.contains(target.start) || !body.contains(target.end)) {
        return { error: "The editing target is unavailable. Refresh the draft text and try again." };
      }
      range.setStart(target.start, target.startOffset);
      range.setEnd(target.end, target.endOffset);
    }

    const selection = document.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    // Use the native editor so the change participates in Thunderbird's Undo.
    if (!document.execCommand("insertText", false, text)) {
      return { error: "Thunderbird could not apply the preview to this editor." };
    }
    snapshot = undefined;
    return { applied: true };
  }

  browser.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message.type === "thunderquail-compose-capture") {
      sendResponse(capture());
    } else if (message.type === "thunderquail-compose-snapshot") {
      sendResponse(snapshotIsCurrent(message.id) ? snapshot.context : null);
    } else if (message.type === "thunderquail-compose-apply") {
      sendResponse(apply(message));
    }
  });
})();
