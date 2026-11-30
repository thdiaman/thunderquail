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
  const button = label => [...document.querySelectorAll("button")].find(item => item.textContent.trim().startsWith(label));

  async function waitFor(fn, label, timeout = 25000) {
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
      check("context line without an email", $("#context-subject").textContent === "No email selected", $("#context-subject").textContent);
      check("context controls always present",
        ["#attachment-scope", "#preview-attachment", "#sync-email", "#remove-attachment", "#exclude-attachment"]
          .every(selector => $(selector) && getComputedStyle($(selector)).display !== "none"));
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
      await waitFor(() => same(actions(), ["What needs a reply?", "Action items from these"]), `follow-ups (now ${actions()})`);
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
      await waitFor(() => !$("#confirm-sharing").hidden, "sharing review");
      const preview = $("#sharing-preview").textContent;
      check("index result is offered", preview.includes("Invoice for the garden project"), preview.slice(0, 160));
      check("new mail the index lacks is offered", preview.includes("Invoice reminder: second notice"), preview.slice(0, 400));
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("Found it"), "answer");
      const tool = window.__llmCalls.find(call => call.role === "tool");
      check("assistant told what the search covered", tool && /coverage/.test(tool.last) && /index is current through/.test(tool.last), tool?.last.slice(-300));
      const details = $(".context-details").textContent;
      check("coverage visible to the user", /matched directly in Thunderbird/.test(details), details);
      check("row after a search", same(actions(), ["Summarize these", "Show more results"]), actions());
    },

    async email() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      window.__selected = window.__data.messages[0];
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => $("#context-subject").textContent === "Reading: Invoice for the garden project", "email attached");
      check("action row with an email", same(actions(), ["Summarize", "Action items", "Draft a reply", "Find related emails"]), actions());
      button("Summarize").click();
      await waitFor(() => same(actions(), ["Draft a reply", "Find related emails"]), `summary follow-ups (now ${actions()})`);
      button("Find related emails").click();
      await waitFor(() => $(".mail-list"), "related results");
      const titles = texts(document.querySelectorAll(".mail-list a.mail-subject"));
      check("related mail includes new mail the index lacks", titles.some(title => title.includes("Invoice reminder")), titles);
      check("the email itself is not listed", !titles.some(title => title === "Invoice for the garden project"), titles);
    },

    async offline() {
      await waitFor(() => indexLabel() === "Index: offline", `offline label (now ${indexLabel()})`);
      check("explains the fallback", /Thunderbird directly/.test($("#index-detail").textContent), $("#index-detail").textContent);
      ask("Find the email about the invoice");
      await waitFor(() => !$("#confirm-sharing").hidden, "sharing review");
      const preview = $("#sharing-preview").textContent;
      check("Thunderbird search finds both", preview.includes("Invoice for the garden project") && preview.includes("Invoice reminder"), preview.slice(0, 300));
      $("#allow-sharing").click();
      await waitFor(() => document.body.textContent.includes("Found it"), "answer");
      check("says no index was used", /No local index was used/.test($(".context-details").textContent), $(".context-details").textContent);
    },

    async composeEmpty() {
      await waitFor(() => !$("#generate-button").disabled, "compose ready");
      const options = [...$("#mode").options].map(option => option.value);
      check("only drafting is offered for an empty draft", same(options, ["draft"]), options);
      check("no disabled options", ![...$("#mode").options].some(option => option.disabled));
      check("selection tools are not shown", $("#selection-tools").hidden);
    },

    async composeSelection() {
      await waitFor(() => !$("#generate-button").disabled, "compose ready");
      const options = [...$("#mode").options].map(option => option.value);
      check("rewrite options offered with a selection", same(options, ["draft", "selection", "body"]), options);
      check("no disabled options", ![...$("#mode").options].some(option => option.disabled));
      check("selection tools shown", !$("#selection-tools").hidden && $("#mode").value === "selection");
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
      await waitFor(() => !$("#confirm-sharing").hidden, "sharing review");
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
      await waitFor(() => !$("#confirm-sharing").hidden, "sharing review");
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
      await waitFor(() => !$("#confirm-sharing").hidden, "approval to share the list");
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
      await waitFor(() => !$("#confirm-mailbox").hidden, "confirmation");
      const description = $("#mailbox-description").textContent;
      const lines = description.split("\n");
      check("names exactly the three emails", lines[0] === "Mark 3 emails as read:" && lines.length === 4 && lines[1].startsWith("• [3] ") && lines[3].startsWith("• [62] "), description);
      check("says how many of the list it changes", /3 of the 62 listed emails \(3, 5, 62\)/.test($("#mailbox-warning").textContent), $("#mailbox-warning").textContent);
      const second = window.__llmCalls.filter(call => call.system.startsWith("You are a Thunderbird assistant")).at(-1);
      check("the shared list stays in the conversation", second.hasListContext && second.roles.filter(role => role === "user").length >= 3, second.roles);
      check("nothing changed before confirming", window.__updated.length === 0);
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Marked 3 emails as read."), "result");
      check("only those three changed", window.__updated.length === 3 && same(window.__updated.map(item => item.read), [true, true, true]), window.__updated);
      check("the rows on screen are read now", [3, 5, 62].every(n => !$(`.mail-row[data-n='${n}']`).classList.contains("is-unread")) && $(".mail-row[data-n='4']").classList.contains("is-unread"));

      ask("Mark them all as read");
      await waitFor(() => !$("#confirm-mailbox").hidden && $("#mailbox-description").textContent.startsWith("Mark 59"), "second confirmation");
      check("lists the 59 that are still unread, not the 3 already done", $("#mailbox-description").textContent.split("\n").length === 60, $("#mailbox-description").textContent.split("\n").length);
      check("the description box scrolls", getComputedStyle($("#mailbox-description")).overflowY === "auto");
      $("#apply-action").click();
      await waitFor(() => document.body.textContent.includes("Marked 59 emails as read."), "all marked");
      check("every email is read now", window.__updated.length === 62 && ![...document.querySelectorAll(".mail-row")].some(row => row.classList.contains("is-unread")));
    },

    async listunseen() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      ask("Which of these emails seem not important?");
      await waitFor(() => !$("#confirm-sharing").hidden, "approval to share the list");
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
      await waitFor(() => !$("#confirm-sharing").hidden, "approval");
      $("#skip-sharing").click();
      await waitFor(() => document.body.textContent.includes("I will not read the list"), "answer");
      ask("Which of these emails seem not important?");
      await waitFor(() => !$("#confirm-sharing").hidden, "asked again, because nothing was shared");
      check("asks again instead of assuming", true);
      $("#skip-sharing").click();
    },

    async markcancel() {
      await waitFor(() => actions().includes("What's new?"), "action row");
      button("What's new?").click();
      await waitFor(() => $(".mail-list"), "card");
      ask("Mark the unimportant ones as read");
      await waitFor(() => !$("#confirm-mailbox").hidden, "confirmation");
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
    },

    async rapid() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const clicked = window.__data.messages.slice(0, 6);
      for (const message of clicked) {
        window.__selected = message;
        window.__fire("mailSelection", { windowId: 1 });
        await sleep(30);
      }
      await waitFor(() => $("#context-subject").textContent === `Reading: ${clicked.at(-1).subject}`, "settled on the last email");
      await sleep(600);
      check("clicking through six emails read only the one it settled on", window.__bodyReads.length <= 2 && window.__bodyReads.at(-1) === clicked.at(-1).id, window.__bodyReads);
    },

    async exclude() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      const first = window.__data.messages[0];
      window.__selected = first;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => $("#context-subject").textContent === `Reading: ${first.subject}`, "attached");
      check("no extra row for Never share", !$(".attachment-exclusion") && $("#exclude-attachment").tagName === "BUTTON" && !!$("#exclude-attachment").closest(".attachment-actions"));
      check("it starts as Never share", $("#exclude-attachment").getAttribute("aria-pressed") === "false" && $("#exclude-attachment").title === "Never share this email");
      $("#exclude-attachment").click();
      await waitFor(() => $("#context-subject").textContent.startsWith("Never shared:"), "excluded");
      check("the button now offers to take it back", $("#exclude-attachment").getAttribute("aria-pressed") === "true" && $("#exclude-attachment").title === "Allow sharing this email again" && !$("#exclude-attachment").disabled);
      check("the exclusion is stored", Object.keys(await browser.storage.local.get(null)).some(key => key.startsWith("excluded_email:")));
      check("nothing is attached and the sync button is off", $("#sync-email").disabled && /shield button/.test($("#context-destination").textContent));
      check("the quick actions do not offer to work on it", !actions().includes("Summarize"), actions());

      const second = window.__data.messages[1];
      window.__selected = second;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => $("#context-subject").textContent === `Selected, not shared: ${second.subject}` || $("#context-subject").textContent === `Reading: ${second.subject}`, "another email");
      window.__selected = first;
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => $("#context-subject").textContent.startsWith("Never shared:"), "still excluded when selected again");
      check("it stays excluded after selecting other emails", $("#exclude-attachment").getAttribute("aria-pressed") === "true");

      $("#exclude-attachment").click();
      await waitFor(() => $("#context-subject").textContent === `Reading: ${first.subject}`, "attached again");
      check("taking it back removes the exclusion and attaches the email", !Object.keys(await browser.storage.local.get(null)).some(key => key.startsWith("excluded_email:")) && $("#exclude-attachment").getAttribute("aria-pressed") === "false");
    },

    async activity() {
      await waitFor(() => indexLabel() === "Index: ready", "index ready");
      check("no activity bar while idle", $("#activity").hidden && !document.body.classList.contains("working"));

      // Quick work, such as reading a clicked email, must not make the bar flash.
      let flashed = false;
      const watcher = setInterval(() => { if (!$("#activity").hidden) flashed = true; }, 20);
      window.__selected = window.__data.messages[0];
      window.__fire("mailSelection", { windowId: 1 });
      await waitFor(() => $("#context-subject").textContent.startsWith("Reading:"), "attached");
      await sleep(700);
      clearInterval(watcher);
      check("reading a clicked email does not flash the bar", !flashed);

      ask("slow test please");
      await waitFor(() => !$("#activity").hidden, "activity bar appears");
      check("the bar names the step", /Connecting|Generating/.test($("#activity-text").textContent), $("#activity-text").textContent);
      check("the animated dots are there", $("#activity .activity-dots").children.length === 3);
      check("the page is marked as working", document.body.classList.contains("working"));
      check("the Stop button is shown", $("#send").getAttribute("aria-label") === "Stop");
      check("the empty reply shows it is coming", getComputedStyle($(".assistant-turn .message-body"), "::before").content !== "none");
      await waitFor(() => /^\d+ s$/.test($("#activity-time").textContent), "elapsed time appears");
      check("an elapsed time counts up", true, $("#activity-time").textContent);
      await waitFor(() => document.body.textContent.includes("Hello."), "answer", 30000);
      await waitFor(() => $("#activity").hidden, "activity bar goes away");
      check("it is gone when the answer is there", $("#activity").hidden && !document.body.classList.contains("working") && $("#activity-time").textContent !== undefined);
      check("an idle empty bubble does not pulse", getComputedStyle($(".assistant-turn .message-body"), "::before").content === "none");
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
      await waitFor(() => !$("#confirm-mailbox").hidden, "confirmation");
      await sleep(600);
      check("the bar steps aside while a confirmation waits for you", $("#activity").hidden);
      $("#cancel-action").click();
      await waitFor(() => document.body.textContent.includes("Mailbox action canceled."), "canceled");
      await sleep(300);
      check("and nothing is left running", $("#activity").hidden && !document.body.classList.contains("working"));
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
