(() => {
  const params = new URLSearchParams(location.search);
  const name = params.get("scenario");
  if (!name) return;
  const checks = [];
  const check = (label, ok, detail = "") => checks.push({ label, ok: Boolean(ok), detail: String(detail).slice(0, 400) });
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  const $ = selector => document.querySelector(selector);
  const texts = nodes => [...nodes].map(node => node.textContent.trim());
  const actions = () => texts($("#quick-actions").querySelectorAll("button"));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  // Really on screen: not just without the hidden attribute, but laid out and not covered by a hidden ancestor.
  const visible = element => Boolean(element) && !element.hidden && element.getClientRects().length > 0 && getComputedStyle(element).visibility !== "hidden";
  // Using is the email the assistant reads. Selected is what is clicked in Thunderbird.
  const using = () => ($("#using-button").hidden ? "" : $("#context-subject").textContent);
  const selected = () => $("#selected-text").textContent;
  const button = label => [...document.querySelectorAll("button")].find(item => item.textContent.trim().startsWith(label));

  async function waitFor(fn, label, timeout = 60000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
      try {
        const value = await fn();
        if (value) return value;
      } catch { /* keep waiting */ }
      await sleep(50);
    }
    check(`timeout: ${label}`, false);
    throw new Error(`timeout: ${label}`);
  }

  const ask = text => {
    $("#prompt").value = text;
    $("#prompt").dispatchEvent(new Event("input"));
    $("#chat-form").requestSubmit();
  };
  const indexLabel = () => $("#index-label").textContent;

  const scenarios = {
    async layout() {
      await waitFor(() => indexLabel() === "Index: ready", `index ready (now: ${indexLabel()})`);
      check("no Mail menu", !$("#mail-menu") && !$("#mail-menu-button") && !$("[data-mail-action]"));
      check("fixed header controls", $("#index-status") && $("#new-chat") && $("#settings"));
      check("index indicator is not a checkbox", !$("#search-index"));
      check("nothing in use and nothing selected", visible($("#using-none")) && $("#using-none").textContent === "nothing" && selected() === "nothing", selected());
      check("no controls when there is nothing to act on", ["#using-button", "#remove-attachment", "#selected-action", "#exclude-attachment"].every(selector => !visible($(selector))));
      check("action row for a fresh chat", same(actions(), ["What's new?", "Find an email", "Write an email"]), actions());
      check("example prompts are shown", getComputedStyle($(".chat-empty")).display !== "none");
      check("action row has no disabled buttons", ![...$("#quick-actions").querySelectorAll("button")].some(item => item.disabled));
      $("#index-status").click();
      await waitFor(() => $("#index-panel").matches(":popover-open"), "index panel opens");
      await waitFor(() => $("#index-folders").children.length >= 3, "folder lines");
      const lines = texts($("#index-folders").children);
      check("folder coverage lines", lines.some(line => line.includes("/ Inbox: up to date")), lines);
      check("panel detail", /3 of 3 folders indexed/.test($("#index-detail").textContent), $("#index-detail").textContent);
      $("#index-rescan").click();
      await waitFor(() => $("#index-rescan-status").textContent.startsWith("Requested"), "rescan requested");
      check("rescan answered", true, $("#index-rescan-status").textContent);
    },

    async whatsnew() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      const note = $(".mail-card-head span").textContent;
      check("counts every unread email", /^62 unread emails in 1 folder/.test(note), note);
      check("the list holds every email, with no show-all step", $(".mail-list").children.length === 62 && !button("Show all"), $(".mail-list").children.length);
      check("every email is a link", $(".mail-list").querySelectorAll("a.mail-subject").length === 62);
      check("the list scrolls inside its own box", getComputedStyle($(".mail-list")).overflowY === "auto" && $(".mail-list").clientHeight < $(".mail-list").scrollHeight);
      check("card buttons use the quiet Copy style", ["Copy list", "Summarize all 62", "Last 24 hours", "Last 7 days"].every(label => button(label)?.closest("footer.message-actions")));
      check("discloses what is shared", document.body.textContent.includes("Summarizing shares each email"));
      button("Summarize all 62").click();
      await waitFor(() => document.body.textContent.includes("Covered 62 of 62"), "digest", 40000);
      const calls = window.__llmCalls;
      check("four batches", calls.filter(call => call.system.startsWith("Summarize each")).length === 4,
        calls.map(call => call.system.slice(0, 12)).join("|"));
      check("one merge", calls.filter(call => call.system.startsWith("Combine the partial")).length === 1);
      check("digest shown", document.body.textContent.includes("merged 4 parts"));
      const refs = calls.flatMap(call => call.refs ?? []);
      check("citations match list positions", refs.includes("Mail 62") && !refs.includes("Mail 63") && refs.length === 62, refs.length);
      await waitFor(() => same(actions(), ["What's new?", "What needs a reply?", "Action items from these"]), `follow-ups (now ${actions()})`);
    },

    async narrow() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => button("Last 7 days"), "narrowing chip");
      button("Last 7 days").click();
      await waitFor(() => /unread emails since/.test($(".mail-card-head span").textContent), "narrowed card");
      const count = Number($(".mail-card-head span").textContent.match(/^(\d+)/)[1]);
      check("fewer emails after narrowing", count > 0 && count < 62, $(".mail-card-head span").textContent);
      check("one card, reused", document.querySelectorAll(".assistant-turn").length === 1);
    },

    async search() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("Find the email about the invoice");
      await waitFor(() => visible($("#confirm-sharing")), "sharing review");
      const preview = $("#sharing-preview").textContent;
      check("index result is offered", preview.includes("Invoice for the garden project"), preview.slice(0, 160));
      check("new mail the index lacks is offered", preview.includes("Invoice reminder: second notice"), preview.slice(0, 400));
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("Found it"), "answer");
      const tool = window.__llmCalls.find(call => call.role === "tool");
      check("assistant told what the search covered", tool && /coverage/.test(tool.last) && /index is current through/.test(tool.last), tool?.last.slice(-300));
      const details = $(".context-details").textContent;
      check("coverage visible to the user", /matched directly in Thunderbird/.test(details), details);
      check("row after a search", same(actions(), ["What's new?", "Summarize these", "Show more results"]), actions());
    },

    async email() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      window.__selected = window.__data.messages[0];
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => using() === "Invoice for the garden project", "email attached");
      check("action row with an email", same(actions(), ["What's new?", "Summarize", "Action items", "Draft a reply", "Related"]), actions());
      button("Summarize").click();
      await waitFor(() => same(actions(), ["What's new?", "Draft a reply", "Related"]), `summary follow-ups (now ${actions()})`);
      button("Related").click();
      await waitFor(() => $(".mail-list"), "related results");
      const titles = texts(document.querySelectorAll(".mail-list a.mail-subject"));
      check("related mail includes new mail the index lacks", titles.some(title => title.includes("Invoice reminder")), titles);
      check("the email itself is not listed", !titles.some(title => title === "Invoice for the garden project"), titles);
    },

    async offline() {
      await waitFor(() => indexLabel() === "Index: offline", `offline label (now ${indexLabel()})`);
      check("explains the fallback", /Thunderbird directly/.test($("#index-detail").textContent), $("#index-detail").textContent);
      ask("Find the email about the invoice");
      await waitFor(() => visible($("#confirm-sharing")), "sharing review");
      const preview = $("#sharing-preview").textContent;
      check("Thunderbird search finds both", preview.includes("Invoice for the garden project") && preview.includes("Invoice reminder"), preview.slice(0, 300));
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("Found it"), "answer");
      check("says no index was used", /No local index was used/.test($(".context-details").textContent), $(".context-details").textContent);
    },

    async composeEmpty() {
      await waitFor(() => !$("#generate-button").disabled, "compose ready");
      const options = [...$("#mode").options].filter(option => !option.disabled).map(option => option.value);
      check("only drafting is offered for an empty draft", same(options, ["draft"]), options);
      check("target and quick actions keep their places for new text",
        $("#mode").value === "draft" && visible($("#quick-action")) && $("#quick-action").disabled);
    },

    async composeSelection() {
      await waitFor(() => !$("#generate-button").disabled, "compose ready");
      const options = [...$("#mode").options].map(option => option.value);
      check("rewrite options offered with a selection", same(options, ["draft", "selection", "body"]), options);
      check("no disabled options", ![...$("#mode").options].some(option => option.disabled));
      check("selection is the default target", $("#mode").value === "selection" && visible($("#quick-action")));
      $("#quick-action").value = "shorten";
      $("#quick-action").dispatchEvent(new Event("change"));
      check("a preset fills the instruction without running the model", /Shorten/.test($("#instruction").value)
        && window.__llmCalls.length === 0);
      $("#generate").requestSubmit();
      await waitFor(() => visible($("#apply")), "editable preview");
      check("preview uses the captured selection", JSON.parse(window.__llmCalls.at(-1).last).text === "Some selected text");
      $("#preview").value = "Edited preview";
      $("#apply").click();
      await waitFor(() => window.__composeEdits.length, "applied");
      check("apply uses the edited preview and the original selection",
        window.__composeEdits[0].mode === "selection" && window.__composeEdits[0].tab === 1
        && window.__composeEdits[0].text === "Edited preview");
    },

    async composeBody() {
      await waitFor(() => !$("#generate-button").disabled, "compose ready");
      check("whole draft is the default without a selection", $("#mode").value === "body" && !$("#quick-action").disabled);
      $("#quick-action").value = "translate";
      $("#quick-action").dispatchEvent(new Event("change"));
      check("translation asks for a language", visible($("#translation-language")) && $("#generate-button").disabled);
      $("#translation-language").value = "Greek";
      $("#translation-language").dispatchEvent(new Event("input"));
      $("#generate").requestSubmit();
      await waitFor(() => visible($("#apply")), "editable preview");
      const request = JSON.parse(window.__llmCalls.at(-1).last);
      check("the same quick actions work on the whole draft", request.text === "Body text"
        && /Translate to Greek/.test(request.instructions) && $("#apply").textContent === "Replace draft text");
    },

    async measure() {
      await waitFor(() => indexLabel() === "Index: ready", "ready");
      const wide = [...document.querySelectorAll("body *")].filter(node => node.getBoundingClientRect().right > innerWidth + 1)
        .map(node => `${node.tagName.toLowerCase()}#${node.id}.${node.className} right=${Math.round(node.getBoundingClientRect().right)}`);
      check(`no horizontal overflow (inner ${innerWidth}, scroll ${document.documentElement.scrollWidth})`, document.documentElement.scrollWidth <= innerWidth, wide.slice(0, 8).join(" | "));
    },

    async copy() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("hello there");
      await waitFor(() => document.body.textContent.includes("Hello."), "answer");
      const userCopy = $(".user-turn .message-actions button");
      check("your message has a Copy action", userCopy && userCopy.textContent.trim() === "Copy");
      userCopy.click();
      await waitFor(() => window.__clipboard.length, "user copy");
      check("copies your message", window.__clipboard.at(-1) === "hello there", window.__clipboard.at(-1));
      const assistantCopy = $(".assistant-turn + .message-actions button, .message-actions button");
      check("reply has Copy", [...document.querySelectorAll(".message-actions button")].some(item => item.textContent.trim().startsWith("Copy")));
      [...document.querySelectorAll(".message-actions button")].filter(item => item.textContent.trim().startsWith("Copy")).at(-1).click();
      await waitFor(() => window.__clipboard.at(-1) === "Hello.", "assistant copy");
      check("copies the reply", true);
      check("no regenerate, edit or debug action", ![...document.querySelectorAll("button")].some(item => /regenerate|edit|debug info/i.test(item.textContent)));

      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      const copyList = button("Copy list");
      check("the What's new card has Copy list", !!copyList);
      copyList.click();
      await waitFor(() => window.__clipboard.at(-1).startsWith("[1] "), "list copied");
      const listLines = window.__clipboard.at(-1).split("\n");
      check("copies every email, numbered", listLines.length === 62 && listLines[61].startsWith("[62] "), listLines.length);

      $("#more-button").click();
      await waitFor(() => $("#more-menu").matches(":popover-open"), "menu opens");
      check("menu items", same(texts($("#more-menu").querySelectorAll("button")), ["Copy conversation", "Save as Markdown", "Clear conversation"]));
      $('[data-more="copy"]').click();
      await waitFor(() => window.__clipboard.at(-1).startsWith("You:\nhello there"), "conversation copied");
      check("conversation has both sides", /ThunderQuail:\nHello\./.test(window.__clipboard.at(-1)), window.__clipboard.at(-1).slice(0, 120));
      $("#more-button").click();
      await waitFor(() => $("#more-menu").matches(":popover-open"), "menu opens again");
      $('[data-more="save"]').click();
      await waitFor(() => window.__saved, "file saved");
      check("saved file name", /^thunderquail-conversation-\d{4}-\d{2}-\d{2}-\d{4}\.md$/.test(window.__saved.name), window.__saved.name);
      check("saved file is Markdown", window.__saved.text.startsWith("# ThunderQuail conversation") && window.__saved.text.includes("### You\n\nhello there"), window.__saved.text.slice(0, 120));
      $("#more-button").click();
      await waitFor(() => $("#more-menu").matches(":popover-open"), "menu opens a third time");
      $('[data-more="clear"]').click();
      await waitFor(() => document.querySelectorAll(".assistant-turn, .user-turn").length === 0, "conversation cleared");
      check("example prompts return", getComputedStyle($(".chat-empty")).display !== "none");
    },

    async debugoff() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("hello there");
      await waitFor(() => document.body.textContent.includes("Hello."), "answer");
      await sleep(1200);
      check("chip is empty and hidden", $("#debug-chip").textContent === "" && getComputedStyle($("#debug-chip")).display === "none");
      check("nothing is written while off", window.__log.length === 0, window.__log.join("").slice(0, 200));
    },

    async debugmeta() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      check("chip shows the level", $("#debug-chip").textContent === "Debug: metadata", $("#debug-chip").textContent);
      ask("Find the email about the invoice");
      await waitFor(() => visible($("#confirm-sharing")), "sharing review");
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("Found it"), "answer");
      await sleep(1200);
      const raw = window.__log.join("");
      const entries = raw.split("\n").filter(Boolean).map(line => JSON.parse(line));
      const events = entries.map(entry => `${entry.area}.${entry.event}`);
      for (const wanted of ["log.started", "settings.loaded", "index.state", "chat.question", "provider.request", "provider.done",
        "chat.tool", "search.done", "privacy.sharing-review", "chat.turn-end"]) {
        check(`logs ${wanted}`, events.includes(wanted), events.join(" "));
      }
      check("no email subjects", !raw.includes("Invoice for the garden project") && !raw.includes("Invoice reminder"));
      check("no question text", !raw.includes("Find the email about the invoice"));
      check("no email text", !raw.includes("450 euros") && !raw.includes("still unpaid"));
      check("no content field at all", entries.every(entry => entry.content === undefined));
      const search = entries.find(entry => `${entry.area}.${entry.event}` === "search.done");
      check("search metadata", search.data.shared >= 1 && /index is current/.test(search.data.coverage) && search.data.ms >= 0, JSON.stringify(search.data));
      const tool = entries.find(entry => entry.event === "tool");
      check("tool name and argument keys", tool.data.name === "search_mail" && tool.data.argumentKeys.includes("query"), JSON.stringify(tool.data));
      check("provider timings", entries.find(entry => entry.event === "done").data.ms >= 0);
      check("every line has a session and page", entries.every(entry => entry.s && entry.page === "chat"));
    },

    async debugcontent() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      check("chip shows the level", $("#debug-chip").textContent === "Debug: content", $("#debug-chip").textContent);
      ask("Find the email about the invoice");
      await waitFor(() => visible($("#confirm-sharing")), "sharing review");
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("Found it"), "answer");
      await sleep(1200);
      const entries = window.__log.join("").split("\n").filter(Boolean).map(line => JSON.parse(line));
      check("question recorded", entries.some(entry => entry.event === "question" && entry.content?.question === "Find the email about the invoice"));
      const search = entries.find(entry => entry.area === "search" && entry.event === "done");
      check("search content recorded", search.content.query === "invoice" && search.content.subjects.includes("Invoice reminder: second notice"), JSON.stringify(search.content));
      const request = entries.filter(entry => entry.event === "request").at(-1);
      check("provider messages recorded", JSON.stringify(request.content.messages).includes("indexed_mail"), JSON.stringify(request.content).slice(0, 200));
      check("answer recorded", entries.some(entry => entry.event === "done" && entry.content?.answer?.includes("Found it")));
    },

    async debuglive() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      check("starts off", $("#debug-chip").textContent === "");
      await browser.storage.local.set({ debug_log: "metadata" });
      await waitFor(() => $("#debug-chip").textContent === "Debug: metadata", "chip appears");
      await browser.storage.local.set({ debug_log: "content" });
      await waitFor(() => $("#debug-chip").textContent === "Debug: content", "chip changes");
      await browser.storage.local.set({ debug_log: "off" });
      await waitFor(() => $("#debug-chip").textContent === "", "chip disappears");
      await sleep(1000);
      const events = window.__log.join("").split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(entry => entry.event === "level").map(entry => `${entry.data.from}>${entry.data.to}`);
      check("level changes are logged", same(events, ["off>metadata", "metadata>content", "content>off"]), events);
    },

    async settingsdebug() {
      await waitFor(() => !$("#fields").disabled, "settings loaded");
      $("#privacy-tab").click();
      await waitFor(() => !$("#privacy-panel").hidden, "privacy tab");
      check("off by default", $("#debug_log").value === "off");
      check("three choices", same([...$("#debug_log").options].map(option => option.text), ["Off", "Metadata only", "Metadata and content"]));
      await waitFor(() => $("#debug-log-path").textContent.endsWith("thunderquail-debug.jsonl"), "path shown");
      check("file name", $("#debug-log-path").textContent.endsWith("thunderquail-debug.jsonl"), $("#debug-log-path").textContent);
      $("#debug_log").value = "content";
      $("#debug_log").dispatchEvent(new Event("change"));
      await waitFor(() => $("#debug-log-status").textContent === "Debug log turned on.", "turned on");
      check("hint for the content level", /prompts|replies/.test($("#debug-log-hint").textContent), $("#debug-log-hint").textContent);
      check("saved without pressing Save settings", (await browser.storage.local.get({ debug_log: "x" })).debug_log === "content");
      $("#debug-log-copy-path").click();
      await waitFor(() => window.__clipboard.at(-1)?.endsWith("thunderquail-debug.jsonl"), "path copied");
      $("#debug-log-open").click();
      await waitFor(() => window.__revealed, "folder revealed");
      await sleep(800);
      $("#debug-log-copy").click();
      await waitFor(() => /Copied the last/.test($("#debug-log-status").textContent), "log copied");
      check("copied log has entries", window.__clipboard.at(-1).includes('"event":"level"'), window.__clipboard.at(-1).slice(0, 100));
      $("#debug-log-clear").click();
      await waitFor(() => window.__logCleared === 1, "log cleared");
      check("clear reports", true);
      $("#debug_log").value = "off";
      $("#debug_log").dispatchEvent(new Event("change"));
      await waitFor(() => $("#debug-log-status").textContent === "Debug log turned off.", "turned off");
    },

    async listflow() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      ask("Which of these emails seem not important?");
      await waitFor(() => visible($("#confirm-sharing")), "approval to share the list");
      check("asks before sharing the list", $("#sharing-title").textContent === "Share the email list?", $("#sharing-title").textContent);
      const preview = $("#sharing-preview").textContent;
      check("preview is the whole list, numbered as on screen", preview.split("\n").length === 62 && preview.includes("[62] ") && preview.includes("[1] "), preview.split("\n").length);
      check("preview has no email text", !preview.includes("450 euros") && !preview.includes("news digest number"));
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("These look unimportant"), "answer");
      const links = [...document.querySelectorAll(".assistant-turn a.citation")];
      check("citations became links", same(links.map(link => link.textContent), ["3", "5", "62"]), links.map(link => link.textContent));
      links[0].click();
      await waitFor(() => window.__opened.length, "citation opened");
      const rowSubject = $(".mail-row[data-n='3'] a.mail-subject").textContent;
      const expected = window.__data.messages.find(item => item.subject === rowSubject);
      check("a citation opens exactly the email shown at that number", window.__opened.at(-1).messageId === expected.id, `${rowSubject} -> ${JSON.stringify(window.__opened.at(-1))}`);

      ask("Mark the unimportant ones as read");
      await waitFor(() => visible($("#confirm-mailbox")), "confirmation");
      const description = $("#mailbox-description").textContent;
      const lines = description.split("\n");
      check("names exactly the three emails", lines[0] === "Mark 3 emails as read:" && lines.length === 4 && lines[1].startsWith("• [3] ") && lines[3].startsWith("• [62] "), description);
      check("says how many of the list it changes", /3 of the 62 listed emails \(3, 5, 62\)/.test($("#mailbox-warning").textContent), $("#mailbox-warning").textContent);
      const second = window.__llmCalls.filter(call => call.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("the list is not repeated in later messages, but the assistant is told it can read it again",
        !second.containsList && !second.hasListContext && /read_listed_emails/.test(second.systemText) && /does not ask the user again/.test(second.systemText), second.roles);
      check("nothing changed before confirming", window.__updated.length === 0);
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Marked 3 emails as read."), "result");
      check("only those three changed", window.__updated.length === 3 && same(window.__updated.map(item => item.read), [true, true, true]), window.__updated);
      check("the rows on screen are read now", [3, 5, 62].every(n => !$(`.mail-row[data-n='${n}']`).classList.contains("is-unread")) && $(".mail-row[data-n='4']").classList.contains("is-unread"));

      ask("Mark them all as read");
      await waitFor(() => visible($("#confirm-mailbox")) && $("#mailbox-description").textContent.startsWith("Mark 59"), "second confirmation");
      check("lists the 59 that are still unread, not the 3 already done", $("#mailbox-description").textContent.split("\n").length === 60, $("#mailbox-description").textContent.split("\n").length);
      check("the description box scrolls", getComputedStyle($("#mailbox-description")).overflowY === "auto");
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Marked 59 emails as read."), "all marked");
      check("every email is read now", window.__updated.length === 62 && ![...document.querySelectorAll(".mail-row")].some(row => row.classList.contains("is-unread")));
    },

    async maillabels() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const unrelated = window.__data.messages.find(message => message.folderId === "f-archive");
      window.__selected = unrelated;
      ask("Which of these emails seem not important?");
      await waitFor(() => visible($("#confirm-sharing")), "approve list sharing");
      check("sharing preview names the folder", /\[3\].* · folder: Inbox/.test($("#sharing-preview").textContent));
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("These look unimportant"), "answer with list references");
      const target = number => window.__data.messages.find(message => message.subject ===
        $(`.mail-row[data-n='${number}'] a.mail-subject`).textContent);
      const first = target(3);
      const second = target(5);
      first.tags = ["$label2"];

      ask("Where are those two messages?");
      await waitFor(() => document.body.textContent.includes("is in Inbox."), "answer with folder");
      check("answer names the folder and links to both emails",
        same(texts([...document.querySelectorAll("a.citation")].slice(-2)), ["3", "5"]));
      check("no second sharing approval", !visible($("#confirm-sharing")));

      ask("Can you flag them for me and apply the Important tag?");
      await waitFor(() => visible($("#confirm-mailbox")), "star and tag proposal");
      const proposal = $("#mailbox-description").textContent;
      check("proposal identifies both numbered emails", proposal.includes("Add a star\nApply “Important”\nMessages to change (2 emails from the numbered list)")
        && proposal.includes(`[3] ${first.subject}`) && proposal.includes(`[5] ${second.subject}`), proposal);
      check("discarded the incorrect folder proposal", !document.body.textContent.includes("I can create a folder instead.")
        && !window.__llmCalls.some(call => call.system.startsWith("Propose at most one mailbox action")));
      check("no writes before confirmation", window.__updated.length === 0);
      $("#cancel-action").click();
      await waitFor(() => document.body.textContent.includes("Mailbox action canceled."), "cancel result");
      check("no writes after canceling", window.__updated.length === 0);

      ask("Can you flag them for me and apply the Important tag?");
      await waitFor(() => visible($("#confirm-mailbox")), "second proposal");
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Updated 2 emails."), "result");
      check("only the listed emails were starred and tagged", same(window.__updated.map(item => item.id).sort(), [first.id, second.id].sort())
        && first.flagged && second.flagged && !unrelated.flagged && same(first.tags, ["$label2", "$label1"]) && same(second.tags, ["$label1"]));

      window.__selected = first;
      window.__fire("mailSelection", { id: 1, windowId: 1 });
      await waitFor(() => selected().includes(first.subject), "new selection");
      ask("Unstar the selected email and remove the Important tag");
      await waitFor(() => visible($("#confirm-mailbox")), "selected email proposal");
      check("confirmation uses the Thunderbird selection", $("#mailbox-description").textContent.includes(first.subject));
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Updated 1 email."), "unstar and remove tag");
      check("the other tag and other message stayed intact", !first.flagged && same(first.tags, ["$label2"])
        && second.flagged && same(second.tags, ["$label1"]));

      $("#selected-action").click();
      await waitFor(() => using() === first.subject && !$("#prompt").disabled, "attach the first email");
      window.__selected = unrelated;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => selected().includes(unrelated.subject) && using() === first.subject, "different email selected");
      ask("Star the attached email");
      await waitFor(() => visible($("#confirm-mailbox")), "attached email proposal");
      check("confirmation identifies the attached email", $("#mailbox-description").textContent.includes(first.subject));
      $("#apply-action").click();
      await waitFor(() => window.__updated.length === 4, "attached email starred");
      check("the starred email is the attachment", first.flagged && !unrelated.flagged);

      const oldId = first.id;
      ask("Can you flag them for me and apply the Important tag?");
      await waitFor(() => visible($("#confirm-mailbox")), "proposal before one email moves");
      window.__moveFromThunderbird(oldId, "f-archive");
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Could not update 1 email."), "stale label target rejected");
      check("starring or tagging skips the stale ID", window.__updated.length === 4 && same(first.tags, ["$label2"]));

      ask("Mark the unimportant ones as read");
      await waitFor(() => visible($("#confirm-mailbox")), "mark read proposal with stale email");
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Marked 2 emails as read."), "other emails marked");
      check("mark read skips the stale ID", first.read === false && window.__updated.length === 6
        && !window.__updated.slice(4).some(update => update.id === oldId));
    },

    async archivefound() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const messages = window.__data.messages;
      const first = messages.find(message => message.subject === "Invoice reminder: second notice");
      const second = messages.find(message => message.subject === "Invoice for the garden project");
      const starOnly = messages.find(message => message.subject === "Lunch on Saturday?");
      const tagOnly = messages.find(message => message.subject === "Flight to Athens");
      for (const message of [first, second, starOnly]) message.flagged = true;
      for (const message of [first, second, tagOnly]) message.tags = ["$label1"];
      window.__selected = starOnly;
      const latestRows = () => [...document.querySelectorAll(".mail-list")].at(-1)?.querySelectorAll(".mail-subject") ?? [];
      const find = async (question, turn) => {
        ask(question);
        await waitFor(() => document.querySelectorAll(".mail-list").length === turn && !$("#send").classList.contains("stop")
          && document.body.textContent.split("Here is your list.").length === turn + 1, question);
        return texts(latestRows());
      };
      check("star-only search reads live stars", same(await find("Find my starred mail", 1), [first.subject, starOnly.subject, second.subject]));
      check("tag-only search uses the tag name", same(await find("Find mail tagged Important", 2), [first.subject, second.subject, tagOnly.subject]));
      check("combined search matches both labels and the text",
        same(await find("Find starred invoice mail tagged Important", 3), [first.subject, second.subject]));
      check("search results show locally without sharing subjects or bodies", !visible($("#confirm-sharing"))
        && window.__bodyReads.length === 0 && !window.__llmCalls.some(call => call.last.includes(first.subject)));

      const request = "Archive these two listed emails";
      const ids = [first.id, second.id];
      ask(request);
      await waitFor(() => visible($("#confirm-mailbox")), "archive proposal");
      const proposal = $("#mailbox-description").textContent;
      check("archive names the results and follows Thunderbird settings", proposal.includes("Thunderbird's archive settings")
        && proposal.includes(`[1] ${first.subject}`) && proposal.includes(`[2] ${second.subject}`), proposal);
      check("archive has no side effects before approval", window.__archived.length === 0);
      $("#cancel-action").click();
      await waitFor(() => document.body.textContent.includes("Mailbox action canceled."), "archive canceled");
      check("cancel leaves both emails in place", window.__archived.length === 0 && first.folderId === "f-inbox" && second.folderId === "f-inbox");

      ask(request);
      await waitFor(() => visible($("#confirm-mailbox")), "stale archive proposal");
      second.folderId = "f-archive";
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("no longer in its original folder"), "stale proposal rejected");
      check("stale target prevents the entire move", window.__archived.length === 0 && first.folderId === "f-inbox");
      second.folderId = "f-inbox";

      ask(request);
      await waitFor(() => visible($("#confirm-mailbox")), "final archive proposal");
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Archived 2 emails."), "archive result");
      check("archive changed only the exact numbered results", same(window.__archived, [ids])
        && first.folderId === "f-archive" && second.folderId === "f-archive" && starOnly.folderId === "f-inbox");
      check("list preserves the numbers and marks both entries archived",
        same([...latestRows()].map(link => link.closest(".mail-row").querySelector(".mail-meta").textContent), ["Archived", "Archived"]));
    },

    async listedreply() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const data = window.__data.messages;
      const first = data.find(message => message.subject === "Invoice for the garden project");
      const latest = data.find(message => message.subject === "Invoice reminder: second notice");
      const unrelated = data.find(message => message.subject === "Lunch on Saturday?");
      window.__selected = unrelated;
      window.__threadIds = [first.id, latest.id];
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "numbered list");

      const request = `Check “${first.subject}” and draft me a response for the last email there`;
      const before = window.__llmCalls.length;
      ask(request);
      await waitFor(() => visible($("#confirm-sharing")), "reply context review");
      const preview = $("#sharing-preview").textContent;
      check("review shows the named thread and latest email", preview.includes(first.subject) && preview.includes(latest.subject)
        && !preview.includes(unrelated.subject));
      check("no search or AI calls before approval", window.__llmCalls.length === before);
      $("#skip-sharing").click();
      await waitFor(() => document.body.textContent.includes("Draft canceled."), "declined reply sharing");
      check("declining ends the request without searching", window.__llmCalls.length === before);

      ask(request);
      await waitFor(() => visible($("#confirm-sharing")), "second review");
      $("#allow-sharing").click();
      await waitFor(() => button("Open Reply in Thunderbird"), "reviewable draft");
      const calls = window.__llmCalls.slice(before);
      check("one draft call used the latest message as the reply target", calls.length === 1
        && calls[0].selectedContext.includes(latest.subject) && !calls[0].tools.includes("search_mail"));
      check("both reply options are available on the same draft", button("Open Reply in Thunderbird")
        && button("Open Reply All in Thunderbird"));
      check("no draft opened before clicking", window.__replies.length === 0);
      button("Open Reply in Thunderbird").click();
      await waitFor(() => document.body.textContent.includes("Reply opened."), "native reply opened");
      button("Open Reply All in Thunderbird").click();
      await waitFor(() => document.body.textContent.includes("Reply All opened."), "native reply all opened");
      check("both options use the same latest email and Thunderbird reply modes", same(window.__replies, [
        { id: latest.id, replyType: "replyToSender" }, { id: latest.id, replyType: "replyToAll" }
      ]), window.__replies);
      check("both options open directly and leave native recipients in place", $(".draft-recipients")?.open === false
        && window.__composeRecipients.length === 0, window.__composeRecipients);
    },

    async forwarddraft() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const original = window.__data.messages.find(message => message.subject === "Lunch on Saturday?");
      window.__selected = original;
      window.__fire("mailSelection", { id: 1, windowId: 1 }, { id: null, messages: [original] });
      await waitFor(() => selected() !== "nothing", "selected mail");
      ask("Forward saying please see below, to lead@example.com, cc team@example.com and bcc archive@example.com");
      const open = await waitFor(() => button("Open Forward in Thunderbird"), "forward review");
      const footer = open.closest("footer");
      const [to, cc, bcc] = footer.querySelectorAll("input");
      check("forward tool offered and mistaken new-draft tool corrected", window.__llmCalls.at(-1).tools.includes("open_forward_draft")
        && footer.textContent.includes(original.subject) && !button("New Draft"));
      check("proposed recipients are editable and omit model guesses", to.value === "lead@example.com"
        && cc.value === "team@example.com" && bcc.value === "archive@example.com");
      check("preview opens no composer", window.__forwards.length === 0);
      bcc.value = "LEAD@example.com";
      open.click();
      await waitFor(() => footer.textContent.includes("Enter each email address only once"), "duplicate addresses flagged");
      check("duplicate across To and Bcc opens no composer", window.__forwards.length === 0);
      bcc.value = "records@example.com";
      open.click();
      await waitFor(() => footer.textContent.includes("Forward draft opened."), "native forward opened");
      check("forward targets original and adds only the note", window.__forwards[0].id === original.id &&
        window.__composeEdits[0].text === "Please see the original below.");
      check("native recipient fields match the review", same(window.__composeRecipients[0].details,
        { to: ["lead@example.com"], cc: ["team@example.com"], bcc: ["records@example.com"] }));

      window.__nativeRecipients = { to: ["Original Sender <sender@example.com>"], cc: ["team@example.com", "project@example.com"] };
      ask("Reply to this and Bcc team@example.com");
      const openReply = await waitFor(() => button("Open Reply All in Thunderbird"), "reply recipient review");
      openReply.click();
      await waitFor(() => openReply.closest("footer").textContent.includes("Reply All opened."), "reply all opened");
      check("Bcc removes a duplicate visible address and keeps other native recipients", same(window.__composeRecipients[1].details,
        { cc: ["project@example.com"], bcc: ["team@example.com"] }));

      button("What's new?").click();
      const entry = await waitFor(() => $(".mail-list li"), "numbered mail list");
      const count = window.__llmCalls.length;
      ask("Forward [1] as an attachment");
      const plain = await waitFor(() => [...document.querySelectorAll("button")]
        .filter(item => item.textContent === "Open Forward in Thunderbird").at(1), "numbered forward review");
      check("plain numbered forward is local and identifies the listed message", window.__llmCalls.length === count
        && entry.textContent.includes(plain.closest("footer").querySelector(".draft-forward-source").textContent.split(" · ")[1]));
      plain.click();
      await waitFor(() => window.__forwards.length === 2, "native forward as attachment");
      check("native attachment mode and no generated note", window.__forwards[1].forwardType === "forwardAsAttachment" &&
        window.__composeEdits.length === 2);
    },

    async listunseen() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("Which of these emails seem not important?");
      await waitFor(() => visible($("#confirm-sharing")), "approval to share the list");
      check("the list was built for the question", !!$(".mail-list") && $(".mail-list").children.length === 62);
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("These look unimportant"), "answer");
      check("no more than the expected model calls", window.__llmCalls.filter(call => call.system.startsWith("You are a Thunderbird assistant")).length === 3,
        window.__llmCalls.map(call => call.role).join(","));
      check("the answer sits in its own bubble below the list", document.querySelectorAll(".assistant-turn").length === 2);
    },

    async declined() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      ask("Which of these emails seem not important?");
      await waitFor(() => visible($("#confirm-sharing")), "approval");
      $("#skip-sharing").click();
      await waitFor(() => document.body.textContent.includes("I will not read the list"), "answer");
      ask("Which of these emails seem not important?");
      await waitFor(() => visible($("#confirm-sharing")), "asked again, because nothing was shared");
      check("asks again instead of assuming", true);
      $("#skip-sharing").click();
    },

    async markcancel() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      ask("Mark the unimportant ones as read");
      await waitFor(() => visible($("#confirm-mailbox")), "confirmation");
      $("#cancel-action").click();
      await waitFor(() => document.body.textContent.includes("Mailbox action canceled."), "canceled");
      check("nothing changed", window.__updated.length === 0 && $(".mail-row[data-n='3']").classList.contains("is-unread"));
    },

    async marknolist() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("Mark the unimportant ones as read");
      await waitFor(() => document.body.textContent.includes("without a list on screen"), "honest answer");
      check("no tool for changing mail was offered without a list", !window.__llmCalls.at(-1).tools.includes("mark_listed_mail"), window.__llmCalls.at(-1).tools);
    },

    async htmlEmail() {
      const { readEmailBody } = await import("./email-context.mjs");
      const original = browser.messages.listInlineTextParts;
      browser.messages.listInlineTextParts = async () => [{
        contentType: "text/html",
        content: '<p>Hello &amp; welcome<br>First line</p><p>Second line</p>' +
          '<style>.fixture { color: red; }</style><template><p>Template text</p></template>' +
          '<div class="moz-cite-prefix">Earlier reply</div><blockquote>Quoted text</blockquote>'
      }];
      try {
        const complete = await readEmailBody(1);
        check("HTML email retains decoded text and line breaks", complete.startsWith("Hello & welcome\nFirst line\nSecond line\n"), complete);
        check("HTML email retains quotes by default", complete.includes("Earlier reply\nQuoted text"), complete);
        check("HTML email omits styles and template content", !/fixture|Template text/.test(complete), complete);
        const excerpt = await readEmailBody(1, { omitQuotes: true });
        check("Sent excerpts omit quoted content", excerpt === "Hello & welcome\nFirst line\nSecond line", excerpt);
      } finally {
        browser.messages.listInlineTextParts = original;
      }
    },

    async markdown() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("format test");
      await waitFor(() => document.body.textContent.includes("first point"), "answer");
      const body = $(".assistant-turn .message-body");
      check("heading, bold, list and table are rendered", body.querySelector("h2") && body.querySelector("strong") && body.querySelectorAll("li").length === 2 && body.querySelector("table"), body.innerHTML.slice(0, 200));
      const link = body.querySelector("a");
      check("links open outside, safely", link?.target === "_blank" && /noopener/.test(link.rel));
      check("no raw Markdown is left on screen", !/\*\*|\| a \||## /.test(body.textContent), body.textContent);
      const sizes = [getComputedStyle(body.querySelector("h2")).fontSize, getComputedStyle(body.querySelector("p")).fontSize];
      check("the heading is styled as a heading", parseFloat(sizes[0]) > parseFloat(sizes[1]), sizes.join(" vs "));
      const { renderMarkdown } = await import("./markdown.mjs");
      const preview = document.createElement("div");
      renderMarkdown(preview, '<strong title="ignored">Bold</strong> <img alt="Image"> <a href="mailto:test@example.test">Mail</a>');
      check("reply markup keeps only supported elements and attributes", preview.querySelector("strong")?.textContent === "Bold" &&
        !preview.querySelector("strong").hasAttribute("title") && !preview.querySelector("img") && !preview.querySelector("a").hasAttribute("href"), preview.innerHTML);
    },

    async rapid() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const clicked = window.__data.messages.slice(0, 6);
      for (const message of clicked) {
        window.__selected = message;
        window.__fire("mailSelection", { windowId: 1 });
        await sleep(30);
      }
      await waitFor(() => using() === clicked.at(-1).subject, "settled on the last email");
      await sleep(600);
      check("clicking through six emails read only the one it settled on", window.__bodyReads.length <= 2 && window.__bodyReads.at(-1) === clicked.at(-1).id, window.__bodyReads);
    },

    async exclude() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const first = window.__data.messages[0];
      window.__selected = first;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => using() === first.subject, "attached");
      check("Never share is not on the bar", !visible($("#exclude-attachment")));
      $("#using-button").click();
      await waitFor(() => visible($("#context-panel")), "the panel opens");
      check("it is a labeled button in the panel", visible($("#exclude-attachment")) && $("#exclude-attachment").textContent === "Never share this email" && $("#context-panel").contains($("#exclude-attachment")));
      $("#exclude-attachment").click();
      await waitFor(() => using() === "", "no longer used");
      check("the panel closes with it", !visible($("#context-panel")));
      check("Selected says never shared and offers to take it back", /never shared$/.test(selected()) && visible($("#selected-action")) && $("#selected-action").textContent === "Allow sharing", selected());
      check("the exclusion is stored", Object.keys(await browser.storage.local.get(null)).some(key => key.startsWith("excluded_email:")));
      check("the quick actions do not offer to work on it, but What's new stays", !actions().includes("Summarize") && actions()[0] === "What's new?", actions());

      const second = window.__data.messages[1];
      window.__selected = second;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => selected() === second.subject, "another email is selected");
      window.__selected = first;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => /never shared$/.test(selected()), "still excluded when selected again");
      $("#selected-action").click();
      await waitFor(() => using() === first.subject, "attached again");
      check("allowing it removes the exclusion and uses the email again", !Object.keys(await browser.storage.local.get(null)).some(key => key.startsWith("excluded_email:")) && selected() === "same email");
    },

    async usingselected() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      check("What's new is there before anything is selected", actions()[0] === "What's new?");
      const [first, second] = window.__data.messages;
      window.__selected = first;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => using() === first.subject, "the first email is used");
      check("before the first message, Using follows Selected", selected() === "same email" && !visible($("#selected-action")) && visible($("#remove-attachment")));
      check("What's new is still there with an email in use", actions()[0] === "What's new?" && actions().includes("Summarize"), actions());

      ask("hello");
      await waitFor(() => document.body.textContent.includes("Hello."), "answer");
      window.__selected = second;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => selected() === second.subject, "another email is clicked");
      check("after the first message, Using stays and Selected differs", using() === first.subject && visible($("#selected-action")) && $("#selected-action").textContent === "Use this");
      check("and What's new did not go away", actions()[0] === "What's new?", actions());
      $("#selected-action").click();
      await waitFor(() => using() === second.subject, "switched");
      check("Use this makes the clicked email the one in use", selected() === "same email" && !visible($("#selected-action")));

      $("#remove-attachment").click();
      await waitFor(() => using() === "", "stopped using it");
      check("the cross stops using it, and Selected offers it again", selected() === second.subject && $("#selected-action").textContent === "Use this");
      $("#selected-action").click();
      await waitFor(() => using() === second.subject, "used again");

      $("#using-button").click();
      await waitFor(() => visible($("#context-panel")), "the panel opens");
      check("the panel says who it is shared with, quietly", /^Shared with mock-llm/.test($("#context-destination").textContent), $("#context-destination").textContent);
      check("it shows exactly what is shared", $("#attachment-text").textContent.includes(second.body), $("#attachment-text").textContent.slice(0, 80));
      check("the whole conversation is a checkbox, off by default", $("#attachment-thread").type === "checkbox" && !$("#attachment-thread").checked);
      $("#attachment-thread").click();
      await waitFor(() => /1\/1 messages/.test($("#context-destination").textContent), "thread included");
      check("turning it on includes the thread, and the panel stays open", $("#attachment-thread").checked && visible($("#context-panel")));
      $("#attachment-thread").click();
      await waitFor(() => !/messages/.test($("#context-destination").textContent), "thread off");
      check("and off again", !$("#attachment-thread").checked);
    },

    async activity() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      check("no activity bar while idle", $("#activity").hidden && !document.body.classList.contains("working"));

      // Quick work, such as reading a clicked email, must not make the bar flash.
      let flashed = false;
      const watcher = setInterval(() => { if (!$("#activity").hidden) flashed = true; }, 20);
      window.__selected = window.__data.messages[0];
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => using() !== "", "attached");
      await sleep(700);
      clearInterval(watcher);
      check("reading a clicked email does not flash the bar", !flashed);

      ask("slow test please");
      await waitFor(() => !$("#activity").hidden, "activity bar appears");
      check("the bar names the step", /Connecting|Generating/.test($("#activity-text").textContent), $("#activity-text").textContent);
      check("the animated dots are there", $("#activity .activity-dots").children.length === 3);
      check("the page is marked as working", document.body.classList.contains("working"));
      check("the Stop button is shown", $("#send").getAttribute("aria-label") === "Stop");
      check("only one loading indicator: the empty reply bubble stays hidden", getComputedStyle($(".assistant-turn")).display === "none" && document.querySelectorAll(".activity-dots").length === 1);
      await waitFor(() => /^\d+ s$/.test($("#activity-time").textContent), "elapsed time appears");
      check("an elapsed time counts up", true, $("#activity-time").textContent);
      await waitFor(() => document.body.textContent.includes("Hello."), "answer", 30000);
      await waitFor(() => $("#activity").hidden, "activity bar goes away");
      check("it is gone when the answer is there", $("#activity").hidden && !document.body.classList.contains("working") && $("#activity-time").textContent !== undefined);
      check("the reply bubble shows once it has text", getComputedStyle($(".assistant-turn")).display !== "none");
    },

    async activityshot() {
      // Leaves a request running, so that a screenshot shows the bar mid-work.
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("hang test please");
      await waitFor(() => !$("#activity").hidden, "activity bar appears");
      await sleep(1500);
      check("the bar is showing while the model has not answered", !$("#activity").hidden && $("#send").getAttribute("aria-label") === "Stop");
    },

    async activityprogress() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      const seen = [];
      const watcher = setInterval(() => {
        if (!$("#activity").hidden && !$("#activity-progress").hidden && $("#activity-progress").hasAttribute("value")) seen.push(Number($("#activity-progress").value));
      }, 10);
      button("Summarize all 62").click();
      await waitFor(() => document.body.textContent.includes("Covered 62 of 62"), "digest", 40000);
      await sleep(200);
      clearInterval(watcher);
      check("a progress bar followed the digest", seen.length > 0 && seen.every(value => value >= 0 && value <= 1), seen.slice(0, 12));
      check("and it moved forward", seen.length < 2 || seen.at(-1) >= seen[0], seen.slice(0, 12));
      check("it is hidden afterwards", $("#activity-progress").hidden && $("#activity").hidden);
    },

    async activityconfirm() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      ask("Mark the unimportant ones as read");
      await waitFor(() => visible($("#confirm-mailbox")), "confirmation");
      await sleep(600);
      check("the bar steps aside while a confirmation waits for you", $("#activity").hidden);
      $("#cancel-action").click();
      await waitFor(() => document.body.textContent.includes("Mailbox action canceled."), "canceled");
      await sleep(300);
      check("and nothing is left running", $("#activity").hidden && !document.body.classList.contains("working"));
    },

    async narration() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      ask("Mark the unimportant ones as read narrate");
      await waitFor(() => visible($("#confirm-mailbox")), "confirmation");
      const bubbles = () => [...document.querySelectorAll(".assistant-turn")].map(turn => turn.textContent.trim());
      check("the model's message is shown with the proposed action", bubbles().some(text => text === "I will mark those three emails as read."), bubbles());
      const message = [...document.querySelectorAll(".assistant-turn")].find(turn => turn.textContent.includes("I will mark"));
      check("the confirmation comes after that message", !!(message.compareDocumentPosition($("#confirm-mailbox")) & Node.DOCUMENT_POSITION_FOLLOWING));
      $("#cancel-action").click();
      await waitFor(() => document.body.textContent.includes("Mailbox action canceled."), "canceled");
      check("the message is still there after the outcome, which has its own bubble", bubbles().includes("I will mark those three emails as read.") && bubbles().some(text => text.startsWith("Mailbox action canceled.")), bubbles());
    },

    async narrationshot() {
      // Leaves the confirmation open, so that a screenshot shows the message and the confirmation together.
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      window.__selected = window.__data.messages[0];
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => using() !== "", "attached");
      ask("move this to Archive please");
      await waitFor(() => visible($("#confirm-mailbox")), "confirmation");
      check("the confirmation is on screen", visible($("#confirm-mailbox")));
    },

    async narrationmove() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const original = window.__data.messages[0];
      window.__selected = original;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => using() !== "", "attached");
      ask("move this to Archive please");
      await waitFor(() => visible($("#confirm-mailbox")), "confirmation");
      const bubbles = () => [...document.querySelectorAll(".assistant-turn")].map(turn => turn.textContent.trim());
      check("the model's message is shown with a folder proposal too", bubbles().includes("I will move the selected email to Archive."), bubbles());
      check("the proposal names the email and the folder", /Move 1 message/.test($("#mailbox-description").textContent), $("#mailbox-description").textContent);
      $("#cancel-action").click();
      await waitFor(() => bubbles().some(text => text.startsWith("Mailbox action canceled.")), "canceled");
      check("both are on screen afterwards", bubbles().includes("I will move the selected email to Archive."), bubbles());
      check("cancel makes no move call", window.__moved.length === 0);

      ask("move this to Archive please");
      await waitFor(() => visible($("#confirm-mailbox")), "proposal for the original selection");
      window.__moveFromThunderbird(original.id, "f-sent");
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("A selected message changed after the proposal."), "stale move blocked");
      check("a stale cached header never authorizes a move", window.__moved.length === 0 && original.folderId === "f-sent");

      const next = window.__data.messages[1];
      const id = next.id;
      window.__selected = next;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => selected().includes(next.subject), "new selection");
      ask("move this to Archive please");
      await waitFor(() => visible($("#confirm-mailbox")), "new move proposal");
      $("#apply-action").click();
      await waitFor(() => bubbles().some(text => text.startsWith("Mailbox action completed.")), "move succeeded with stale cache");
      check("move reports success from the actual source folder", same(window.__moved, [{ ids: [id], folderId: "f-archive" }])
        && next.folderId === "f-archive");
    },

    async memory() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const stored = async () => (await browser.storage.local.get({ assistant_memory: "" })).assistant_memory;
      ask("Remember that newsletters from News are not important");
      await waitFor(() => visible($("#confirm-memory")), "the note is shown for approval");
      check("the note is offered, and the user can edit it", $("#memory-note").value === "newsletters from News are not important" && !$("#memory-note").readOnly, $("#memory-note").value);
      check("it says where the note goes and who sees it", /Settings > Assistant > Memory/.test($("#memory-destination").textContent) && /mock-llm/.test($("#memory-destination").textContent), $("#memory-destination").textContent);
      check("nothing is saved before approval", (await stored()) === "");
      $("#memory-note").value += " (checked monthly)";
      $("#save-memory").click();
      await waitFor(() => document.body.textContent.includes("Noted, I will remember that."), "reply");
      check("the edited note is saved", (await stored()) === "newsletters from News are not important (checked monthly)", await stored());
      check("the panel is closed afterwards", !visible($("#confirm-memory")));

      ask("hello again");
      await waitFor(() => document.body.textContent.includes("Hello."), "next answer");
      const call = window.__llmCalls.filter(item => item.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("the next message carries the memory", call.systemText.includes("newsletters from News are not important (checked monthly)") && call.systemText.includes("Notes the user keeps for you"));
      check("the model is told notes never allow changes without confirmation", call.systemText.includes("never allow changing mail without the user's confirmation"));

      ask("Remember that newsletters from News are NOT important (checked monthly)");
      await waitFor(() => document.body.textContent.includes("I already knew that."), "duplicate answer");
      check("a note that is already there is not asked about again", !visible($("#confirm-memory")) && (await stored()).split("\n").length === 1);
    },

    async memorydecline() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("Remember that I never want to see this");
      await waitFor(() => visible($("#confirm-memory")), "approval");
      $("#skip-memory").click();
      await waitFor(() => document.body.textContent.includes("Okay, I will not remember it."), "reply");
      check("declining saves nothing", (await browser.storage.local.get({ assistant_memory: "" })).assistant_memory === "");
      ask("hello");
      await waitFor(() => document.body.textContent.includes("Hello."), "next answer");
      const call = window.__llmCalls.filter(item => item.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("and the next message has no notes", !call.systemText.includes("Notes the user keeps for you"));
      check("but still explains how a note can be proposed", call.systemText.includes("Call remember"));
    },

    async memoryfull() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("Remember that this note does not fit");
      await waitFor(() => visible($("#confirm-memory")), "approval");
      $("#save-memory").click();
      await waitFor(() => document.body.textContent.includes("Your memory is full."), "reply");
      const kept = (await browser.storage.local.get({ assistant_memory: "" })).assistant_memory;
      check("a full memory is left alone", kept.length === 1990 && /^y+$/.test(kept), kept.length);
      const tool = window.__llmCalls.find(call => call.role === "tool");
      check("the model is told to explain how to make room", /Settings > Assistant > Memory/.test(tool?.last ?? ""), tool?.last);
    },

    async settingsmemory() {
      await waitFor(() => !$("#fields").disabled, "settings loaded");
      check("the first tab is called Assistant", $("#model-tab").textContent.trim() === "Assistant", $("#model-tab").textContent);
      check("the memory box is on that tab", $("#model-panel").contains($("#assistant_memory")) && $("#assistant_memory").maxLength === 2000);
      check("it shows the saved notes", $("#assistant_memory").value === "First note.\nSecond note.", JSON.stringify($("#assistant_memory").value));
      check("it explains where the notes go and that nothing changes by itself", /chat provider/.test($("#memory-hint").textContent) && /confirmed first/.test($("#memory-hint").textContent));
      $("#assistant_memory").value = "Only this.";
      $("#settings button[type=submit]").click();
      await waitFor(() => $("#status").textContent === "Settings saved.", "saved");
      check("Save settings stores the edited notes", (await browser.storage.local.get({ assistant_memory: "" })).assistant_memory === "Only this.");
    },

    async parallel() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("parallel test please");
      await waitFor(() => document.body.textContent.includes("Found it"), "answer", 30000);
      check("no error when the model asks for two tools at once", $(".reply-result").textContent === "", $(".reply-result").textContent);
      check("the first tool ran", !!$(".mail-list") && $(".mail-list").children.length === 62);
      const last = window.__llmCalls.filter(call => call.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("every tool call it made got an answer", last.assistantCallIds.length === 2 && last.assistantCallIds.every(id => last.toolIds.includes(id)), JSON.stringify([last.assistantCallIds, last.toolIds]));
    },

    async listpull() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      ask("Which of these emails seem not important?");
      await waitFor(() => visible($("#confirm-sharing")), "approval, the first time");
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("These look unimportant"), "answer");
      ask("hello");
      await waitFor(() => document.body.textContent.includes("Hello."), "unrelated answer");
      const unrelated = window.__llmCalls.filter(call => call.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("an unrelated question does not carry the list", !unrelated.containsList && unrelated.roles.length <= 6, JSON.stringify([unrelated.containsList, unrelated.roles]));
      let asked = false;
      const watcher = setInterval(() => { if (visible($("#confirm-sharing"))) asked = true; }, 10);
      ask("Which of these emails seem not important?");
      await waitFor(() => document.body.textContent.split("These look unimportant").length === 3, "answered a second time", 30000);
      clearInterval(watcher);
      check("reading the same list again does not ask the user again", !asked);
      const again = window.__llmCalls.filter(call => call.role === "tool").at(-1);
      check("the model got the list back through the tool", /\[62\] /.test(again.last) || again.last.includes("listed_emails"), again.last.slice(0, 80));
    },

    async historywindow() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      for (const word of ["one", "two", "three"]) {
        ask(`hello ${word}`);
        await waitFor(() => document.querySelectorAll(".assistant-turn").length === ["one", "two", "three"].indexOf(word) + 1 && document.body.textContent.includes("Hello."), `answer ${word}`);
        await sleep(100);
      }
      const call = window.__llmCalls.filter(item => item.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("with a window of one exchange, the third question is sent with only the previous one", call.roles.join(",") === "system,user,assistant,user", call.roles.join(","));
    },

    async historydefault() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      for (const word of ["one", "two", "three", "four"]) {
        ask(`hello ${word}`);
        await waitFor(() => document.querySelectorAll(".assistant-turn").length === ["one", "two", "three", "four"].indexOf(word) + 1 && document.body.textContent.includes("Hello."), `answer ${word}`);
        await sleep(100);
      }
      const call = window.__llmCalls.filter(item => item.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("by default the three earlier exchanges are all sent", call.roles.join(",") === "system,user,assistant,user,assistant,user,assistant,user", call.roles.join(","));
    },

    async historyshorten() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      for (const text of ["long answer test one", "long answer test two", "hello"]) {
        ask(text);
        await sleep(300);
        await waitFor(() => !$("#send").disabled || $("#prompt").value === "", `sent ${text}`);
        await waitFor(() => document.querySelectorAll(".assistant-turn").length >= ["long answer test one", "long answer test two", "hello"].indexOf(text) + 1 && $("#send").getAttribute("aria-label") === "Send", `answered ${text}`);
      }
      const call = window.__llmCalls.filter(item => item.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("an older long answer is shortened", call.assistantLengths[0] < 700 && call.assistantShortened[0], JSON.stringify(call.assistantLengths));
      check("the newest answer stays whole", call.assistantLengths[1] >= 3000 && !call.assistantShortened[1], JSON.stringify(call.assistantLengths));
    },

    async settingshistory() {
      await waitFor(() => !$("#fields").disabled, "settings loaded");
      const input = $("#history_turns");
      check("the setting is on the Assistant tab, as a number from 0 to 20", $("#model-panel").contains(input) && input.type === "number" && input.min === "0" && input.max === "20");
      check("it shows the saved value", input.value === "3", input.value);
      check("it explains what it does", /earlier question-and-answer pairs/.test($("#history-hint").textContent));
      input.value = "2";
      $("#settings button[type=submit]").click();
      await waitFor(() => $("#status").textContent === "Settings saved.", "saved");
      check("Save settings stores it", (await browser.storage.local.get({ history_turns: "x" })).history_turns === "2");
    },

    async notsetup() {
      await waitFor(() => indexLabel() === "Index: not set up", `label (now ${indexLabel()})`);
      check("still offers actions", same(actions(), ["What's new?", "Find an email", "Write an email"]), actions());
      $("#index-status").click();
      await waitFor(() => $("#index-panel").matches(":popover-open"), "panel");
      check("rescan hidden when not set up", $("#index-rescan").hidden);
    }
  };

  window.addEventListener("load", async () => {
    try {
      await scenarios[name]();
    } catch (error) {
      check(`exception: ${error.message}`, false);
    }
    const result = document.createElement("pre");
    result.id = "__result";
    result.textContent = JSON.stringify({ scenario: name, ok: checks.every(item => item.ok), checks });
    document.body.append(result);
  });
})();
