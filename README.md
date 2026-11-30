# ThunderQuail

ThunderQuail adds streaming chat, email drafting, and confirmed mailbox actions to Thunderbird. The optional Python companion searches a local index of cached mail.

## Install and configure the extension

For published builds, see the [downloads and channel-switching guide](https://thdiaman.github.io/thunderquail/). To build and install from source, follow the steps below.

1. Run `python package_extension.py` from the repository root.
2. In Thunderbird 128 or later, open **Add-ons and Themes > Extensions > gear icon > Install Add-on From File**. Select the XPI in `dist/`. Thunderbird prompts for extra permissions because the in-window panel uses an Experiment API.
3. Click the quail icon in the Mail window, then **Settings**. Enter an OpenAI-compatible API base URL ending in `/v1`, the model name, and its API key if required. Examples include local Ollama at `http://127.0.0.1:11434/v1` and Ollama Cloud at `https://ollama.com/v1`.
4. Click **Test chat connection**, grant access to the provider when prompted, then click **Save settings**.

For development, use **Debug Add-ons > Load Temporary Add-on** and select `extension/manifest.json`. Use **Reload** there after making changes.

## Publish a release

1. In the GitHub repository's **Settings > Pages**, set the source to **GitHub Actions**. Allow release tags in the `github-pages` environment if deployment restrictions apply. The release workflow's `GITHUB_TOKEN` needs permission to push the feed commit to `main`.
2. Bump the version in `extension/manifest.json` (for example, to `0.13.1`), commit the change on `main`, and push with `git push origin main`.
3. With the release commit still checked out, create and push a tag using `v` followed by the exact manifest version.

   ```powershell
   git tag v0.13.1
   git push origin v0.13.1
   ```

4. Wait for the GitHub Actions release workflow to finish. It publishes both packages, commits `docs/updates.json` to `main`, and deploys GitHub Pages. With `main` checked out, run `git pull --ff-only origin main` to get the workflow’s commit. Verify the [published update feed](https://thdiaman.github.io/thunderquail/updates.json) points to the new GitHub XPI. If a run fails after publishing the release, rerun it from the same tag.
5. Download `thunderquail-atn.xpi` from the release and submit it manually to Add-ons for Thunderbird (ATN). Once the listing is public, replace the search link in `docs/index.html` with the direct listing URL.

## Use ThunderQuail

- **Chat.** An empty chat follows the email selected in Thunderbird. The context strip below the chat header shows the provider host and lets you preview or remove the attachment before sending. Switch to **Full thread** to include excerpts from up to 24 messages in Thunderbird’s same-folder thread. The first send or a manual removal stops the chat from following the selection. Use **Sync** or **+ Attach selected** to change what you share. Turn off **Auto-attach selected email on new chat** under **Settings > Assistant** to attach messages manually.
- **Quick actions.** The row above the text box shows what applies right now and never lists an unavailable action. With no email it offers **What's new?**, **Find an email**, and **Write an email**. With an email attached it offers **Summarize**, **Action items**, **Draft a reply**, and **Find related emails**. After a result it offers follow-ups, such as **Shorter**, **More formal**, **Friendlier**, and **Translate** after a draft. The header, the email context line, and the index status never change. **New chat** clears the conversation. Press **Enter** to send or **Shift+Enter** for a new line. Use **Stop** during search or streaming and **Retry** after a failed turn.
- **Compose.** Click **ThunderQuail** in the compose toolbar to draft or rewrite. Select text before opening it to access **Rewrite**, **Shorten**, **Translate**, and tone shortcuts. Review the preview, then apply it to replace the selected text. **Writing system prompt** in Settings customizes phrasing, greetings, and tone for chat and compose.
- **Thunderbird identity.** When you share an email in chat, ThunderQuail includes the account’s display name if it can resolve the identity. The attachment preview shows the name alongside the email text. In the compose window, drafting uses the active From identity. New drafts leave the signature to Thunderbird unless you ask for one.
- **Copy and save.** Your own messages and each reply have **Copy**, and the What's new and related-email cards have **Copy list**, in the same quiet button style as the other card actions. Replies are formatted as Markdown (headings, lists, tables, bold), and it renders while the reply streams. The **⋯** menu in the header copies the whole conversation, saves it as a Markdown file, or clears it.
- **Activity.** While the assistant works, a bar above the text box shows animated dots, the current step (for example “Searching mail…”), and how long it has been running, with a progress bar for long jobs such as summarizing many emails. It appears after a third of a second, so quick work does not make it flash, and it steps aside while a confirmation waits for you. Press **Stop** (■) to cancel. The assistant does its Thunderbird work in small pieces and pauses while you click through emails, so Thunderbird stays responsive.
- **Memory.** Under **Settings > Assistant > Memory** you can keep short notes for the assistant, one per line, such as “Newsletters from news@example.com are not important; offer to mark them as read.” They go to your chat provider with every chat message, so keep secrets out of them (credentials are masked). While you chat, the assistant can propose a note, for example when you tell it a lasting preference. You see the note, can edit it, and decide whether to save it, and nothing is saved otherwise. Delete a line in Settings to forget it. The memory is up to 2,000 characters, and it is not used when drafting or rewriting in the compose window. Notes never change anything by themselves: every change to your mail is still confirmed first.
- **Message actions.** Use **Copy** to copy an assistant reply and **Context used** to see which email or indexed excerpts were shared. **Draft reply** starts drafting for the email used in that reply. Generated drafts offer **Open Reply in Thunderbird** when an original email is available, or **New Draft** to start a separate message. Review, edit, and send from the compose window.
- **Writing profile.** In **Settings > Writing > Writing profile from Sent mail**, all Sent folders start checked. Uncheck any you want to exclude, then click **Review Sent samples**. ThunderQuail selects up to 12 excerpts from the last 90 days, favoring a mix of folders, Greek and Latin writing, and message lengths. Each preview shows its source folder and can be edited or removed. Only the remaining excerpt text goes to your chat provider when you approve sharing. Review and save the resulting style guide to use it in compose and reply drafts. Repeat to rebuild it, or clear the profile and save to turn it off.
- **Mailbox actions.** Use a model that supports streaming tool calls, then ask to create, rename, or move a folder or to move messages. Review the action before approving it. Requests to delete or remove mail move it to the account's Junk folder after confirmation.

## Add indexed search

**What's new.** Click **What's new?** or ask for unread mail, mail from this week, or mail since a date. ThunderQuail reads your Thunderbird folders live, not the index, so the answer is current. It covers your own folders and skips junk, trash, drafts, sent, outbox, and templates. There is no limit on the count. The reply is a numbered list that holds every email, in a box that scrolls inside the chat. Each email is a link that opens it in Thunderbird, and unread emails are bold. Click **Summarize all N** to share each email's subject, sender, date, and up to 1,200 characters of its text with the provider shown on the card. You approve once for the whole list. The emails are summarized in batches of 20 and combined into one digest whose `[Mail n]` citations are links to the listed emails. Use **Last 24 hours** or **Last 7 days** to narrow a large result. Never-share exclusions still apply.

**Working with the list.** You can ask about the listed emails, for example “which of these look unimportant?”. The assistant cannot read the list until you approve: it asks to share only the numbered subjects, senders, and dates (no email text), and you see exactly what goes to your provider. Once shared, the list stays in the conversation, and the assistant cites emails by number, such as [12], which becomes a link. You can also ask it to **mark emails as read or unread**. Before anything changes, a confirmation lists every email that will change, with the same numbers as the list, and says how many of the listed emails that is. Nothing changes until you click **Apply action**, and only emails from the list on screen can be changed. This needs the Thunderbird permission to modify message properties, which Thunderbird asks you to approve when the update adds it.

**Searching.** Ask the assistant to find mail by topic, sender, or date. Without the companion, Thunderbird's own search covers your mailbox, including message bodies stored locally. With the companion, the assistant searches the index by meaning and also searches Thunderbird for mail the index has not reached yet: mail newer than a folder's last update and folders still being indexed. **Context used** under the reply says what the search covered. You review the excerpts before they go to your provider. **Find related emails** works the same way for the attached email and skips the original and its folder thread. After a draft, **Use my past replies** (or typing “use similar past replies”) searches indexed Sent folders for messages from your identities. Review the examples under **Draft with these replies** before sharing them. Standard drafts use your Writing Profile and the current email.

**Index status.** The **Index** indicator in the header is a status, not a switch: Not set up, Offline, Starting, Building n%, Ready, or Error. Click it for per-folder coverage, indexing progress, and **Check for new mail now**.

1. Use your checkout or extract **Source code (zip)** from the [latest ThunderQuail release](https://github.com/thdiaman/thunderquail/releases/latest). From that directory, use Python 3.10 or later. Install dependencies once, then start the companion:

   ```powershell
   python -m pip install -r companion/requirements.txt
   python -m companion
   ```

2. The companion answers at once and indexes in the background, so the first build can take a while. Leave that terminal open. In a second terminal in the same directory, run `python -m companion --show-token`. In **Settings > Indexing**, paste the token into **Companion token**, set the URL to `http://127.0.0.1:49371`, click **Test companion connection**, and save.
3. On later runs, use `python -m companion`. The companion reuses its token and index. If it cannot choose the profile, use `--profile` with the path shown under Thunderbird’s **Help > Troubleshooting Information > Profile Folder**. For an existing index in a custom location, pass the same `--db-dir` each time.
4. The assistant can search when your question needs mailbox history. Review and approve the excerpts before they go to your provider. Click a source beneath the answer to open the email in Thunderbird. Under **Settings > Indexing**, use **Indexed search scope** to restrict results by account or folder and **Index coverage** to check for skipped stores. Chat continues if the companion is offline or a search times out, and searches then use Thunderbird directly.

The companion reads MBOX files without locking or modifying them. It downloads `intfloat/multilingual-e5-small` on first use, runs embeddings locally with ONNX Runtime, and stores the vectors and searchable text in LanceDB outside the Thunderbird profile. Coverage includes mail bodies cached locally in MBOX format. Folders are indexed Inbox and Sent first, and searches work on what is already indexed while the rest is built. An interrupted build resumes where it stopped. Existing embeddings are reused when possible. On Windows, the default index is in `%LOCALAPPDATA%\ThunderQuail\index`. The companion keeps the token in a separate file in the parent directory.

The companion checks the mailboxes for new mail every 5 minutes. Change the interval with `--poll-seconds`, or use 0 to turn polling off. To check right away, click **Check for new mail now** in the index status or run `python -m companion --rescan`. If you turn on **Settings > Indexing > Update the index when new mail arrives** (off by default), ThunderQuail also asks for a check about a minute after the last new message. Searches include mail the index has not reached yet either way.

On startup, unchanged MBOX files are skipped. For files that have changed, the companion verifies old bytes sequentially and checks appended messages or records in changed blocks. It keeps existing search rows when only Thunderbird’s status headers changed and reconciles message offsets after compaction. An older index needs one scan to record offsets and block hashes. If the MBOX still matches the index checkpoint, unique Message-IDs let the companion reuse the existing rows without decoding and chunking those messages again.

Run `python -m companion --check-embeddings` to verify the embedding model without opening a mailbox. The companion binds to loopback. `GET /health` reports the state (starting, indexing, ready, or error). `GET /scopes`, `GET /status` (progress and per-folder coverage), `POST /search`, and `POST /rescan` require the companion bearer token.

## What the chat provider receives

ThunderQuail checks outgoing model text locally for common credentials, including private keys, API tokens, and passwords in configuration snippets. When detected in a prompt, compose request, or email preview, the values are masked for review. The check is pattern-based and may miss unfamiliar formats.

Use the shield button in the email context line (**Never share this email**) to exclude that message from selected-email context, indexed excerpts, and Sent samples. **Skip this time** applies only to the current preview unless you also mark an email for exclusion. Press the same button again, shown pressed while the email is excluded, to allow sharing it again, or manage all saved exclusions in **Settings > Privacy**. Exclusions match the email's Message-ID across folders and accounts. ThunderQuail skips mail without a usable ID. The rule applies when ThunderQuail selects an email as a source.

On Send, the configured provider receives your prompt and prior chat turns. If you attached an email, it also receives its subject, sender, and up to 12,000 characters of readable body on each send. You can preview or exclude that email in the composer. The assistant can search the local index and Thunderbird. If you approve the results preview, the provider receives up to four excerpts with subject, sender, date, and up to 1,200 characters of text each. Prior replies may still quote email text. Use **New chat** to clear the current conversation and its attachment. Mailbox proposals can also include folder names and the subjects of selected messages. The LanceDB database and embedding vectors stay local. Summarizing **What's new** sends the subject, sender, date, and up to 1,200 characters of each listed email once you click **Summarize all N**, in batches.

## Debug log

If something goes wrong, you can turn on a log that records what ThunderQuail did, and send it with your report. It is off by default. Under **Settings > Privacy > Debug log** choose:

- **Metadata only.** Actions, tool names, counts, sizes, timings, folder names and states, and errors. No subjects, senders, email text, prompts or replies.
- **Metadata and content.** Also your prompts, search queries, email subjects, the excerpts sent to your provider, and the provider's replies. Email text can appear in the file, so share it with care.

Credentials are masked at both levels. While the log is on, a **Debug** label shows in the chat header, and it stays on until you turn it off, including after Thunderbird restarts. The log is one file on your computer, `thunderquail-debug.jsonl`, in a `thunderquail` folder inside Thunderbird's local profile folder. Settings shows the exact path, with buttons to copy it, open the folder, copy the end of the log, or clear it. The file moves to `thunderquail-debug.1.jsonl` when it reaches 5 MB, replacing the previous copy. Nothing is sent anywhere.
