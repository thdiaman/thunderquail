const fields = { to: "To", cc: "Cc", bcc: "Bcc" };
const addressPattern = /[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?/gi;
const addressKey = address => address.toLowerCase();
const mailboxKey = mailbox => addressKey(mailbox.trim().match(/<([^<>]+)>\s*$/)?.[1]?.trim() ?? mailbox.trim());

export const recipientProperties = Object.fromEntries(Object.entries(fields).map(([field, label]) => [field, {
  type: "array", items: { type: "string" },
  description: `Addresses for ${label}. Only copy email addresses explicitly supplied by the user. Omit names without addresses.`
}]));

export function proposedRecipients(parameters, request) {
  const mentioned = new Set((request.match(addressPattern) ?? []).map(addressKey));
  const proposed = {};
  for (const [field, label] of Object.entries(fields)) {
    const addresses = parameters[field] ?? [];
    if (!Array.isArray(addresses) || addresses.some(address => typeof address !== "string")) {
      throw new Error(`The chat model supplied invalid ${label} recipients.`);
    }
    proposed[field] = [...new Set(addresses.map(address => address.trim()))]
      .filter(address => mentioned.has(addressKey(address)));
  }
  return proposed;
}

export function draftRecipientEditor(proposed = {}, adding = false) {
  const details = document.createElement("details");
  details.className = "draft-recipients";
  details.open = Object.values(proposed).some(addresses => addresses.length);
  const summary = document.createElement("summary");
  summary.textContent = adding ? "Add recipients (To, Cc, Bcc)" : "Recipients (To, Cc, Bcc)";
  const inputs = new Map();
  details.append(summary);
  for (const [field, name] of Object.entries(fields)) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "email";
    input.multiple = true;
    input.value = (proposed[field] ?? []).join(", ");
    label.append(name, input);
    details.append(label);
    inputs.set(field, input);
  }
  return {
    details,
    read() {
      const recipients = {};
      const seen = new Set();
      for (const [field, input] of inputs) {
        if (!input.validity.valid) {
          details.open = true;
          input.focus();
          throw new Error(`Enter email addresses in ${fields[field]}, separated by commas.`);
        }
        const addresses = input.value.split(",").map(address => address.trim()).filter(Boolean);
        for (const address of addresses) {
          const key = addressKey(address);
          if (seen.has(key)) {
            details.open = true;
            input.focus();
            throw new Error("Enter each email address only once across To, Cc and Bcc.");
          }
          seen.add(key);
        }
        if (addresses.length) recipients[field] = addresses;
      }
      return recipients;
    }
  };
}

export async function addDraftRecipients(tabId, additions) {
  if (!Object.keys(additions).length) return;
  const current = await browser.compose.getComposeDetails(tabId);
  const assigned = new Map(Object.entries(additions)
    .flatMap(([field, addresses]) => addresses.map(address => [addressKey(address), field])));
  const changes = {};
  for (const field of Object.keys(fields)) {
    const existing = current[field] ?? [];
    const retained = existing.filter(mailbox => {
      const key = mailboxKey(mailbox);
      return !assigned.has(key) || assigned.get(key) === field;
    });
    const present = new Set(retained.map(mailboxKey));
    const added = (additions[field] ?? []).filter(address => !present.has(addressKey(address)));
    if (retained.length !== existing.length || added.length) changes[field] = [...retained, ...added];
  }
  if (Object.keys(changes).length) await browser.compose.setComposeDetails(tabId, changes);
}
