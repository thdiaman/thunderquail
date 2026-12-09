import { debugLog, errorInfo, startTimer } from "./debug-log.mjs";
import { redactContent } from "./privacy.mjs";
import { chatProvider } from "./provider.mjs";

function eventData(block) {
  return block.split(/\r?\n/)
    .filter(line => line.startsWith("data:"))
    .map(line => line.slice(5).replace(/^ /, ""))
    .join("\n");
}

export async function streamChat(settings, messages, signal, onText, { tools, onToolCall, onResponse } = {}) {
  const { endpoint } = chatProvider(settings);
  const { api_key, chat_model, indexer_token } = settings;
  const headers = { "Content-Type": "application/json", Accept: "text/event-stream" };
  if (api_key) {
    headers.Authorization = `Bearer ${api_key}`;
  }
  const secrets = [api_key, indexer_token];
  const outgoing = messages.map(message => ({
    ...message,
    content: redactContent(message.content, secrets),
    ...(message.tool_calls && { tool_calls: message.tool_calls.map(call => ({
      ...call, function: { ...call.function, arguments: redactContent(call.function.arguments, secrets) }
    })) })
  }));

  const elapsed = startTimer();
  debugLog("provider", "request", {
    host: endpoint.host, model: chat_model, messages: outgoing.length,
    chars: outgoing.reduce((total, message) => total + String(message.content ?? "").length, 0),
    tools: tools?.map(tool => tool.function.name)
  }, { messages: outgoing });
  let response;
  try {
    response = await fetch(`${endpoint.href.replace(/\/+$/, "")}/chat/completions`, {
      method: "POST",
      headers,
      credentials: "omit",
      redirect: "error",
      body: JSON.stringify({ model: chat_model, messages: outgoing, stream: true, tools }),
      signal
    });
  } catch (cause) {
    debugLog("provider", "error", { stage: "connect", ms: elapsed(), ...errorInfo(cause) });
    throw new Error("Could not reach the chat endpoint. Check the provider URL and connection.");
  }
  if (!response.ok) {
    const error = new Error(`The chat provider returned HTTP ${response.status}.`);
    error.status = response.status;
    debugLog("provider", "error", { stage: "http", ms: elapsed(), ...errorInfo(error) });
    throw error;
  }
  if (!response.body || !response.headers.get("Content-Type")?.toLowerCase().includes("text/event-stream")) {
    debugLog("provider", "error", { stage: "not-a-stream", ms: elapsed(), contentType: response.headers.get("Content-Type") });
    throw new Error("The chat provider did not return an event stream.");
  }
  debugLog("provider", "response", { ms: elapsed() });
  onResponse?.();

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let answer = "";
  let toolCallDeltas = 0;
  const finished = () => debugLog("provider", "done", { chars: answer.length, toolCallDeltas, ms: elapsed() }, { answer });

  function consume(block) {
    const data = eventData(block);
    if (data === "[DONE]") {
      return true;
    }
    if (!data) {
      return false;
    }
    const event = JSON.parse(data);
    if (event.error) {
      throw new Error("The chat provider reported a streaming error.");
    }
    const choice = event.choices?.[0];
    for (const delta of choice?.delta?.tool_calls ?? []) {
      toolCallDeltas++;
      onToolCall?.(delta);
    }
    const text = choice?.delta?.content;
    if (typeof text === "string") {
      answer += text;
      onText(answer);
    }
    return Boolean(choice?.finish_reason);
  }

  try {
    while (true) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      let separator;
      while ((separator = /\r?\n\r?\n/.exec(buffer))) {
        const block = buffer.slice(0, separator.index);
        buffer = buffer.slice(separator.index + separator[0].length);
        if (consume(block)) {
          finished();
          return answer;
        }
      }
      if (done) {
        if (consume(buffer)) {
          finished();
          return answer;
        }
        throw new Error("The chat stream ended before the reply completed.");
      }
    }
  } catch (error) {
    debugLog("provider", "error", { stage: "stream", chars: answer.length, ms: elapsed(), ...errorInfo(error) });
    throw error;
  } finally {
    reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
