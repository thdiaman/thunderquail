// A mock Thunderbird `browser`, a mock chat provider, and a same-origin route to the real companion.
(() => {
  const params = new URLSearchParams(location.search);
  const request = new XMLHttpRequest();
  request.open("GET", "/__data.json", false);
  request.send();
  const data = JSON.parse(request.responseText);
  window.__data = data;
  window.__llmCalls = [];
  window.__opened = [];
  window.__composeEdits = [];
  window.__replies = [];
  window.__forwards = [];
  window.__composeRecipients = [];
  window.__updated = [];
  window.__archived = [];
  window.__moved = [];
  window.__bodyReads = [];
  window.__selected = null;
  window.__log = [];
  window.__logCleared = 0;
  window.__clipboard = [];
  window.__saved = null;
  Object.defineProperty(navigator, "clipboard", { value: { writeText: async text => { window.__clipboard.push(text); } } });
  // A saved file is an anchor with a download name. Capture it instead of opening a dialog.
  const originalAnchorClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.download) return originalAnchorClick.call(this);
    fetch(this.href).then(response => response.text()).then(text => { window.__saved = { name: this.download, text }; });
  };

  const listeners = {};
  const event = name => ({ addListener: fn => (listeners[name] ??= []).push(fn), removeListener() {} });
  window.__fire = (name, ...args) => (listeners[name] ?? []).forEach(fn => fn(...args));

  const folderOf = id => data.folders.find(folder => folder.id === id);
  const header = message => ({
    id: message.id, headerMessageId: message.headerMessageId, subject: message.subject, author: message.author,
    date: new Date(message.date), read: message.read, flagged: Boolean(message.flagged), tags: message.tags ?? [],
    folder: { ...folderOf(message.folderId), isVirtual: false, isUnified: false },
    recipients: ["me@example.com"], ccList: [], bccList: []
  });
  const cachedHeaders = new Map();
  window.__moveFromThunderbird = (id, folderId) => {
    const message = data.messages.find(item => item.id === id);
    if (!message) throw new Error(`Message not found: ${id}`);
    cachedHeaders.set(id, header(message));
    message.folderId = folderId;
    message.id += 1000;
  };
  const matches = (message, query) => {
    const ids = query.folderId === undefined ? null : [].concat(query.folderId);
    if (ids && !ids.includes(message.folderId)) return false;
    if (query.read !== undefined && message.read !== query.read) return false;
    if (query.flagged !== undefined && Boolean(message.flagged) !== query.flagged) return false;
    if (query.headerMessageId !== undefined && message.headerMessageId !== query.headerMessageId) return false;
    if (query.tags && !Object.keys(query.tags.tags).every(tag => message.tags?.includes(tag))) return false;
    const when = new Date(message.date);
    if (query.fromDate && !(when > query.fromDate)) return false;
    if (query.toDate && !(when < query.toDate)) return false;
    if (query.author && !message.author.toLowerCase().includes(query.author.toLowerCase())) return false;
    if (query.fullText && !`${message.subject} ${message.body} ${message.author}`.toLowerCase().includes(query.fullText.toLowerCase())) return false;
    return true;
  };
  const lists = new Map();
  let nextList = 0;
  const page = (found, offset = 0) => {
    const more = offset + 100 < found.length;
    const id = more ? `list${++nextList}` : null;
    if (id) lists.set(id, { found, offset: offset + 100 });
    return { id, messages: found.slice(offset, offset + 100).map(header) };
  };

  const port = params.get("cport");
  const configured = port !== "none";
  const stored = {
    base_url: "http://mock-llm/v1", chat_model: "mock", api_key: "",
    indexer_url: configured ? `http://127.0.0.1:${port}` : "", indexer_token: configured ? "t".repeat(43) : "",
    indexer_timeout: "5", indexer_scope: "all", auto_attach_email: true, assistant_memory: params.get("memory") ?? "", history_turns: params.get("turns") ?? "6", debug_log: params.get("debug") ?? "off"
  };
  const accounts = data.accounts.map(account => ({ ...account, rootFolder: { id: `root-${account.id}`, accountId: account.id, isRoot: true, path: "/" } }));

  window.browser = {
    tabs: {
      query: async () => [{ id: 1, type: params.get("tabtype") ?? "mail", windowId: 1, active: true }],
      get: async id => ({ id, type: params.get("tabtype") ?? "mail", windowId: 1 }),
      onActivated: event("tabsActivated"),
      sendMessage: async (id, message) => {
        if (message.type === "thunderquail-compose-apply") window.__composeEdits.push({ tab: id, ...message });
        return { id: "s1", selected: params.get("sel") ? "Some selected text" : "",
          text: params.get("body") || params.get("sel") ? "Body text" : "", insertionAtCursor: true, applied: true };
      }
    },
    mailTabs: {
      getSelectedMessages: async () => ({ id: null, messages: window.__selected ? [header(window.__selected)] : [] }),
      onSelectedMessagesChanged: event("mailSelection")
    },
    messageDisplay: {
      getDisplayedMessages: async () => [], onMessagesDisplayed: event("messagesDisplayed"),
      open: async options => { window.__opened.push(options); }
    },
    quailOverlay: {
      toggle: async () => {},
      getThread: async id => {
        const ids = window.__threadIds?.includes(id) ? window.__threadIds : [id];
        return { ids, total: ids.length, headerIds: [] };
      },
      appendLog: async text => { window.__log.push(text); },
      readLog: async maxBytes => window.__log.join("").slice(-maxBytes),
      clearLog: async () => { window.__log.length = 0; window.__logCleared++; },
      revealLog: async () => { window.__revealed = true; },
      getLogInfo: async () => ({ path: "C:\\mock\\thunderquail-debug.jsonl", size: window.__log.join("").length })
    },
    runtime: { openOptionsPage: async () => {} },
    storage: {
      local: {
        get: async keys => {
          if (keys === null) return { ...stored };
          if (typeof keys === "string") return keys in stored ? { [keys]: stored[keys] } : {};
          return { ...keys, ...Object.fromEntries(Object.keys(keys).filter(key => key in stored).map(key => [key, stored[key]])) };
        },
        set: async values => { Object.assign(stored, values); window.__fire("storageChanged", Object.fromEntries(Object.entries(values).map(([key, value]) => [key, { newValue: value }])), "local"); }, remove: async key => { delete stored[key]; }
      },
      onChanged: event("storageChanged")
    },
    folders: {
      query: async (query = {}) => data.folders.filter(folder => !query.specialUse || query.specialUse.some(use => folder.specialUse.includes(use)))
        .map(folder => ({ ...folder, isVirtual: false, isUnified: false })),
      getFolderCapabilities: async () => ({ canDeleteMessages: true })
    },
    accounts: { list: async () => accounts, get: async id => accounts.find(account => account.id === id) },
    identities: { get: async () => ({ name: "Me" }) },
    messages: {
      tags: { list: async () => [{ key: "$label1", tag: "Important" }, { key: "$label2", tag: "Work" }] },
      get: async id => {
        const message = data.messages.find(item => item.id === id);
        const found = message ? header(message) : cachedHeaders.get(id);
        if (!found) throw new Error(`Message not found: ${id}`);
        return found;
      },
      query: async query => page(data.messages.filter(message => matches(message, query))),
      continueList: async id => { const list = lists.get(id); return page(list.found, list.offset); },
      abortList: async id => { lists.delete(id); },
      listInlineTextParts: async id => {
        window.__bodyReads.push(id);
        return [{ contentType: "text/plain", content: data.messages.find(message => message.id === id).body }];
      },
      update: async (id, properties) => {
        const message = data.messages.find(item => item.id === id);
        if (!message && !cachedHeaders.has(id)) throw new Error(`Message not found: ${id}`);
        if (message) Object.assign(message, properties);
        window.__updated.push({ id, ...properties });
      },
      move: async (ids, folderId) => {
        window.__moved.push({ ids, folderId });
        for (const id of ids) window.__moveFromThunderbird(id, folderId);
      },
      archive: async ids => {
        window.__archived.push(ids);
        for (const id of ids) {
          const message = data.messages.find(item => item.id === id);
          message.folderId = "f-archive";
          message.id += 1000;
        }
      }
    },
    compose: {
      getComposeDetails: async () => ({ identityId: "id1", ...window.__nativeRecipients }),
      beginReply: async (id, replyType) => { window.__replies.push({ id, replyType }); return { id: 2 }; },
      beginForward: async (id, forwardType) => { window.__forwards.push({ id, forwardType }); return { id: 2 }; },
      setComposeDetails: async (tab, details) => { window.__composeRecipients.push({ tab, details }); }
    },
    scripting: { executeScript: async () => [] }, permissions: { request: async () => true }
  };

  const realFetch = window.fetch.bind(window);
  const sse = (events, delay = 0) => new Response(new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      for (const item of events) {
        controller.enqueue(encoder.encode(`data: ${typeof item === "string" ? item : JSON.stringify(item)}\n\n`));
        await new Promise(resolve => setTimeout(resolve, 0));
      }
      controller.close();
    }
  }), { headers: { "Content-Type": "text/event-stream" } });

  function llm(init) {
    const body = JSON.parse(init.body);
    const messages = body.messages;
    const system = typeof messages[0].content === "string" ? messages[0].content : "";
    const last = messages.at(-1);
    const names = (body.tools ?? []).map(tool => tool.function.name);
    const record = {
      system: system.slice(0, 60), role: last.role, tools: names, roles: messages.map(item => item.role),
      last: typeof last.content === "string" ? last.content.slice(0, 4000) : "",
      hasListContext: messages.some(item => item.role === "user" && typeof item.content === "string" && item.content.includes('"listed_emails"')),
      systemText: system,
      containsList: messages.some(item => typeof item.content === "string" && item.content.includes("[62] ")),
      assistantLengths: messages.filter(item => item.role === "assistant").map(item => String(item.content ?? "").length),
      assistantShortened: messages.filter(item => item.role === "assistant").map(item => String(item.content ?? "").endsWith("[shortened]")),
      totalChars: messages.reduce((total, item) => total + String(item.content ?? "").length, 0),
      assistantCallIds: (messages.findLast(item => item.role === "assistant" && item.tool_calls)?.tool_calls ?? []).map(item => item.id),
      toolIds: messages.filter(item => item.role === "tool").map(item => item.tool_call_id)
    };
    let payload;
    try { payload = JSON.parse(last.content); } catch { payload = null; }
    const asked = [...messages].reverse().find(item => item.role === "user" && !String(item.content).includes('"listed_emails"'));
    let question = "";
    if (asked) {
      try { question = String(JSON.parse(asked.content).request ?? asked.content); } catch { question = String(asked.content); }
    }
    const call = (name, args) => ({ name, arguments: JSON.stringify(args) });
    const digestCall = system.startsWith("Summarize each") || system.startsWith("Combine the") || system.startsWith("Write a digest");
    const delay = /hang test/i.test(question) ? 600000 : /slow test/i.test(question) ? 4200 : digestCall ? 300 : 0;
    let text = "Hello.";
    let tool;
    let preface = "";
    let second;
    if (system.startsWith("Propose at most one mailbox action")) {
      preface = "I will move the selected email to Archive.";
      tool = call("move_selected_messages", { folder: "F2" });
    } else if (system.startsWith("Draft a reply to the attached email")) {
      record.selectedContext = Array.isArray(payload.email_context)
        ? payload.email_context.find(part => part.selected)?.text : payload.email_context;
      text = "Thanks for the reminder. I’ll check the invoice and follow up.";
    } else if (system.startsWith("Summarize each supplied email")) {
      record.refs = payload.excerpts.map(item => item.reference);
      text = payload.excerpts.map(item => `- [${item.reference}] ${item.subject}`).join("\n");
    } else if (system.startsWith("Combine the partial summaries")) {
      text = `Needs your attention:\n- merged ${payload.partial_summaries.length} parts`;
    } else if (system.startsWith("Write a digest")) {
      record.refs = payload.excerpts.map(item => item.reference);
      text = `Digest of ${payload.excerpts.length} emails`;
    } else if (last.role === "tool") {
      let result = {};
      try { result = JSON.parse(last.content); } catch { /* A plain text result. */ }
      if (result.status === "list_shown_to_user") {
        if (/not important|unimportant|which of these/i.test(question) && names.includes("read_listed_emails")) tool = call("read_listed_emails", {});
        else text = "Here is your list.";
      } else if (result.status === "use_label_tool") {
        tool = call("read_listed_emails", {});
      } else if (result.status === "use_archive_tool") {
        tool = call("archive_listed_mail", { numbers: [1, 2] });
      } else if (result.listed_emails) {
        if (/flag them for me/i.test(question)) {
          tool = call("update_mail_labels", { target: "listed", numbers: [3, 5], flagged: true, add_tags: ["Important"] });
        } else if (/where are those two/i.test(question)) {
          text = [3, 5].map(number => {
            const line = result.listed_emails.split("\n").find(row => row.startsWith(`[${number}] `));
            const folder = line?.match(/ · folder: ([^·]+?)(?: · unread)?$/)?.[1].trim();
            return `- [${number}] is in ${folder ?? "an unknown folder"}.`;
          }).join("\n");
        } else {
          text = "These look unimportant: [3], [5] and [62]. I can mark them as read if you like.";
        }
      } else if (result.status === "sharing_declined") {
        text = "Understood, I will not read the list.";
      } else if (result.status === "saved") {
        text = "Noted, I will remember that.";
      } else if (result.status === "declined") {
        text = "Okay, I will not remember it.";
      } else if (result.status === "already_remembered") {
        text = "I already knew that.";
      } else if (result.status === "memory_full") {
        text = "Your memory is full.";
      } else {
        text = "Found it: see [Mail 1].";
      }
    } else {
      const hasList = system.includes("numbered list of");
      if (/parallel test/i.test(question) && names.includes("list_new_mail")) {
        tool = call("list_new_mail", { unread: true });
        second = call("search_mail", { query: "invoice" });
      } else if (/long answer test/i.test(question)) {
        text = "word ".repeat(600);
      } else if (/^remember that /i.test(question) && names.includes("remember")) {
        tool = call("remember", { note: question.replace(/^remember that /i, "") });
      } else if (question.startsWith("Forward saying")) {
        tool = call("draft_email", { body: "Please see the original below.", to: ["lead@example.com"],
          cc: ["team@example.com"], bcc: ["archive@example.com", "guessed@example.com"] });
      } else if (question.startsWith("Reply to this and Bcc")) {
        tool = call("open_reply_draft", { body: "Thanks for the update.", bcc: ["team@example.com"] });
      } else if (/flag them for me/i.test(question) && names.includes("update_mail_labels")) {
        preface = "I can create a folder instead.";
        tool = call("propose_mailbox_action", {});
      } else if (/where are those two/i.test(question) && names.includes("read_listed_emails")) {
        tool = call("read_listed_emails", {});
      } else if (/^unstar the selected/i.test(question) && names.includes("update_mail_labels")) {
        tool = call("update_mail_labels", { target: "selected", flagged: false, remove_tags: ["Important"] });
      } else if (/^star the attached/i.test(question) && names.includes("update_mail_labels")) {
        tool = call("update_mail_labels", { target: "using", flagged: true });
      } else if (/^find my starred mail/i.test(question)) {
        tool = call("search_mail", { query: "", starred: true });
      } else if (/^find mail tagged important/i.test(question)) {
        tool = call("search_mail", { query: "", tags: ["important"] });
      } else if (/^find starred invoice mail tagged important/i.test(question)) {
        tool = call("search_mail", { query: "invoice", starred: true, tags: ["Important"] });
      } else if (/^archive these two listed/i.test(question) && names.includes("archive_listed_mail")) {
        preface = "I will move the current selection.";
        tool = call("propose_mailbox_action", {});
      } else if (/not important|unimportant|which of these/i.test(question) && !/mark/i.test(question)) {
        if (!hasList && names.includes("list_new_mail")) tool = call("list_new_mail", { unread: true });
        else if (hasList && names.includes("read_listed_emails")) tool = call("read_listed_emails", {});
      } else if (/mark/i.test(question) && names.includes("mark_listed_mail")) {
        if (/narrate/i.test(question)) preface = "I will mark those three emails as read.";
        tool = /\ball\b/i.test(question) ? call("mark_listed_mail", { all: true, read: true }) : call("mark_listed_mail", { numbers: [3, 5, 62], read: true });
      } else if (/mark/i.test(question)) {
        text = "I cannot mark mail without a list on screen.";
      } else if (/format test/i.test(question)) {
        text = "## Summary\n\nThis is **bold** and a [link](https://example.com).\n\n- first point\n- second point\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
      } else if (/move this to archive/i.test(question) && names.includes("propose_mailbox_action")) {
        tool = call("propose_mailbox_action", {});
      } else if (/invoice/i.test(question) && names.includes("search_mail")) {
        tool = call("search_mail", { query: "invoice" });
      } else if (/what'?s new|unread/i.test(question) && names.includes("list_new_mail")) {
        tool = call("list_new_mail", { unread: true });
      }
    }
    window.__llmCalls.push(record);
    if (tool) {
      const id = `call${window.__llmCalls.length}`;
      return sse([...(preface ? [{ choices: [{ delta: { content: preface } }] }] : []), { choices: [{ delta: { tool_calls: [{ index: 0, id, type: "function", function: tool }] } }] },
        ...(second ? [{ choices: [{ delta: { tool_calls: [{ index: 1, id: `${id}b`, type: "function", function: second }] } }] }] : []),
        { choices: [{ delta: {}, finish_reason: "tool_calls" }] }, "[DONE]"], delay);
    }
    return sse([{ choices: [{ delta: { content: text } }] }, { choices: [{ delta: {}, finish_reason: "stop" }] }, "[DONE]"], delay);
  }

  window.fetch = (input, init = {}) => {
    const url = input instanceof URL ? input : new URL(typeof input === "string" ? input : input.url, location.href);
    if (url.host === "mock-llm") return Promise.resolve(llm(init));
    if (url.host === "127.0.0.1:49998") return realFetch(`/__companion${url.pathname}`, { method: init.method, body: init.body, signal: init.signal });
    return realFetch(input, init);
  };
})();
