export const updateMailLabelsTool = {
  type: "function",
  function: {
    name: "update_mail_labels",
    description: "Star or unstar messages, or apply or remove existing Thunderbird tags. The user confirms the exact messages and changes. Use this for flagging and tagging requests.",
    parameters: {
      type: "object",
      properties: {
        target: { type: "string", enum: ["listed", "using", "selected"],
          description: "listed for emails in the active numbered list, using for the single email attached to the chat, selected for the Thunderbird selection." },
        numbers: { type: "array", items: { type: "integer" }, description: "The exact numbers of the listed emails to change." },
        all: { type: "boolean", description: "True only if the user requests changing the whole active list." },
        flagged: { type: "boolean", description: "True to add a star, false to remove it." },
        add_tags: { type: "array", items: { type: "string" }, description: "Existing Thunderbird tag names to apply." },
        remove_tags: { type: "array", items: { type: "string" }, description: "Existing Thunderbird tag names to remove." }
      },
      required: ["target"],
      additionalProperties: false
    }
  }
};

const labelFields = Object.keys(updateMailLabelsTool.function.parameters.properties);

export function parseLabelRequest(parameters) {
  const { target, numbers, all, flagged, add_tags = [], remove_tags = [] } = parameters;
  if (Object.keys(parameters).some(key => !labelFields.includes(key)) ||
      !["listed", "using", "selected"].includes(target) ||
      (target !== "listed" && (numbers !== undefined || all !== undefined)) ||
      (flagged !== undefined && typeof flagged !== "boolean")) {
    throw new Error("The chat model supplied invalid arguments for changing stars or tags.");
  }
  for (const names of [add_tags, remove_tags]) {
    if (!Array.isArray(names) || names.some(name => typeof name !== "string" || !name.trim())) {
      throw new Error("Use existing Thunderbird tag names.");
    }
  }
  if (flagged === undefined && !add_tags.length && !remove_tags.length) {
    throw new Error("The chat model did not specify a star or tag change.");
  }
  return { target, numbers, all, flagged, addTags: add_tags, removeTags: remove_tags };
}

export function resolveTagNames(names, tags) {
  const resolved = names.map(input => {
    const name = input.trim().toLowerCase();
    const choices = tags.filter(tag => tag.tag.toLowerCase() === name);
    if (!choices.length) throw new Error(`Thunderbird has no tag named “${input.trim()}”.`);
    if (choices.length > 1) throw new Error(`More than one Thunderbird tag is named “${input.trim()}”.`);
    return choices[0];
  });
  return [...new Set(resolved)];
}

export function resolveTagChanges(request, tags) {
  const addTags = resolveTagNames(request.addTags, tags);
  const removeTags = resolveTagNames(request.removeTags, tags);
  if (addTags.some(tag => removeTags.includes(tag))) {
    throw new Error("Choose whether to apply or remove each tag.");
  }
  return { flagged: request.flagged, addTags, removeTags };
}

export function describeLabelChanges({ flagged, addTags, removeTags }) {
  const names = tags => tags.map(({ tag }) => `“${tag}”`).join(", ");
  return [
    flagged !== undefined && (flagged ? "Add a star" : "Remove the star"),
    addTags.length && `Apply ${names(addTags)}`,
    removeTags.length && `Remove ${names(removeTags)}`
  ].filter(Boolean);
}

export function labelUpdate(message, { flagged, addTags, removeTags }) {
  const properties = {};
  if (flagged !== undefined && Boolean(message.flagged) !== flagged) properties.flagged = flagged;
  if (addTags.length || removeTags.length) {
    const before = new Set(message.tags ?? []);
    const after = new Set(before);
    for (const { key } of addTags) after.add(key);
    for (const { key } of removeTags) after.delete(key);
    if (after.size !== before.size || [...after].some(key => !before.has(key))) properties.tags = [...after];
  }
  return properties;
}

// Keep an explicit star or tag request out of the folder planner if the provider chooses the wrong tool.
export function isLabelRequest(question) {
  return /\b(?:unstar|unflag|untag)\b|\b(?:star|flag|tag)\s+(?:them|it|these|those|this|the (?:emails?|messages?|selected)|(?:emails?|messages?)\s+\d|\[?\d)|\b(?:add|apply|remove|clear)\b[^.!?\n]*?\b(?:stars?|flags?|tags?)\s+(?:to|from|on|for)\b/i.test(question);
}
