import { randomUUID } from "node:crypto";
import type { ErrorRequestHandler } from "express";
import express from "express";
import { getConfigurationError, processMessage } from "./agent.js";
import type {
  FoundryResponse,
  FoundryResponsesRequest,
  ResponseInputItem
} from "./types.js";

const app = express();
app.use(express.json({ limit: "10mb" }));

function extractUserText(body: FoundryResponsesRequest): string {
  if (typeof body.input === "string") {
    return body.input.trim();
  }

  if (!Array.isArray(body.input)) {
    return "";
  }

  const parts: string[] = [];
  for (const item of body.input as ResponseInputItem[]) {
    if (typeof item.content === "string") {
      parts.push(item.content);
      continue;
    }

    for (const content of item.content ?? []) {
      if (
        typeof content.text === "string" &&
        (!content.type ||
          content.type === "input_text" ||
          content.type === "output_text" ||
          content.type === "text")
      ) {
        parts.push(content.text);
      }
    }
  }

  return parts.join("\n").trim();
}

function createResponse(
  request: FoundryResponsesRequest,
  text: string,
  model: string
): FoundryResponse {
  return {
    id: `resp_${randomUUID()}`,
    object: "response",
    created_at: Math.floor(Date.now() / 1000),
    status: "completed",
    error: null,
    incomplete_details: null,
    model,
    output: [
      {
        id: `msg_${randomUUID()}`,
        type: "message",
        status: "completed",
        role: "assistant",
        content: [{ type: "output_text", text, annotations: [] }]
      }
    ],
    output_text: text,
    metadata: request.metadata ?? {}
  };
}

function writeSseResponse(res: express.Response, response: FoundryResponse): void {
  res.status(200);
  res.set({
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
    "Content-Type": "text/event-stream"
  });
  res.flushHeaders();

  let sequenceNumber = 0;
  const emit = (event: Record<string, unknown>): void => {
    res.write(`data: ${JSON.stringify({ ...event, sequence_number: sequenceNumber++ })}\n\n`);
  };

  const item = response.output[0];
  const content = item.content[0];
  const inProgressResponse = { ...response, status: "in_progress", output: [] };

  emit({ type: "response.created", response: inProgressResponse });
  emit({ type: "response.in_progress", response: inProgressResponse });
  emit({ type: "response.output_item.added", output_index: 0, item: { ...item, content: [] } });
  emit({
    type: "response.content_part.added",
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    part: { ...content, text: "" }
  });
  emit({
    type: "response.output_text.delta",
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    delta: content.text
  });
  emit({
    type: "response.output_text.done",
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    text: content.text
  });
  emit({
    type: "response.content_part.done",
    item_id: item.id,
    output_index: 0,
    content_index: 0,
    part: content
  });
  emit({ type: "response.output_item.done", output_index: 0, item });
  emit({ type: "response.completed", response });
  res.write("data: [DONE]\n\n");
  res.end();
}

app.get("/readiness", (_req, res) => {
  const configurationError = getConfigurationError();
  if (configurationError) {
    res.status(503).json({ status: "not_ready", error: configurationError });
    return;
  }

  res.status(200).json({ status: "ready" });
});

app.get("/healthz", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

app.post("/responses", async (req, res) => {
  const requestBody = req.body as FoundryResponsesRequest;
  const userText = extractUserText(requestBody);
  if (!userText) {
    res.status(400).json({
      error: { message: "The request must contain non-empty input text", type: "invalid_request_error" }
    });
    return;
  }

  const abortController = new AbortController();
  req.once("aborted", () => abortController.abort());
  res.once("close", () => {
    if (!res.writableEnded) {
      abortController.abort();
    }
  });

  try {
    const result = await processMessage(
      userText,
      abortController.signal,
      req.header("x-agent-foundry-call-id") ?? undefined
    );
    const response = createResponse(requestBody, result.text, result.model);

    if (requestBody.stream === true) {
      writeSseResponse(res, response);
      return;
    }

    res.status(200).json(response);
  } catch (error: unknown) {
    if (abortController.signal.aborted) {
      return;
    }

    const message = error instanceof Error ? error.message : "Unknown error";
    res.status(502).json({ error: { message, type: "upstream_error" } });
  }
});

const jsonErrorHandler: ErrorRequestHandler = (error, _req, res, next) => {
  if (error instanceof SyntaxError && "body" in error) {
    res.status(400).json({
      error: { message: "The request body is not valid JSON", type: "invalid_request_error" }
    });
    return;
  }

  next(error);
};
app.use(jsonErrorHandler);

const port = Number(process.env.PORT ?? "8088");
if (!Number.isInteger(port) || port < 1 || port > 65_535) {
  throw new Error(`PORT must be a valid TCP port, received: ${process.env.PORT}`);
}

const server = app.listen(port, "0.0.0.0", () => {
  console.log(`Foundry TypeScript hosted agent listening on port ${port}`);
});

function shutdown(signal: NodeJS.Signals): void {
  console.log(`Received ${signal}; shutting down`);
  server.close((error) => {
    if (error) {
      console.error("Graceful shutdown failed", error);
      process.exitCode = 1;
    }
  });

  setTimeout(() => {
    console.error("Graceful shutdown timed out");
    process.exit(1);
  }, 10_000).unref();
}

process.once("SIGTERM", () => shutdown("SIGTERM"));
process.once("SIGINT", () => shutdown("SIGINT"));
