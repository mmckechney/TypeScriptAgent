import { DefaultAzureCredential } from "@azure/identity";
import type { AgentTurnResult } from "./types.js";

const projectEndpoint = process.env.FOUNDRY_PROJECT_ENDPOINT?.replace(/\/$/, "");
const modelDeployment =
  process.env.FOUNDRY_MODEL_NAME ??
  process.env.AZURE_AI_MODEL_DEPLOYMENT_NAME ??
  process.env.FOUNDRY_MODEL_DEPLOYMENT_NAME;
const credential = new DefaultAzureCredential();

export function getConfigurationError(): string | undefined {
  if (!projectEndpoint) {
    return "FOUNDRY_PROJECT_ENDPOINT is not configured";
  }

  if (!modelDeployment) {
    return "FOUNDRY_MODEL_NAME or AZURE_AI_MODEL_DEPLOYMENT_NAME is not configured";
  }

  return undefined;
}

function extractOutputText(response: unknown): string {
  if (!response || typeof response !== "object") {
    return "";
  }

  const payload = response as {
    output_text?: unknown;
    output?: Array<{
      content?: Array<{ type?: string; text?: unknown }>;
    }>;
  };

  if (typeof payload.output_text === "string") {
    return payload.output_text;
  }

  return (payload.output ?? [])
    .flatMap((item) => item.content ?? [])
    .filter((content) => content.type === "output_text" && typeof content.text === "string")
    .map((content) => content.text as string)
    .join("");
}

export async function processMessage(
  userInput: string,
  signal: AbortSignal,
  foundryCallId?: string
): Promise<AgentTurnResult> {
  const configurationError = getConfigurationError();
  if (configurationError || !projectEndpoint || !modelDeployment) {
    throw new Error(configurationError ?? "Foundry model configuration is invalid");
  }

  const token = await credential.getToken("https://ai.azure.com/.default");
  if (!token) {
    throw new Error("DefaultAzureCredential did not return an access token");
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token.token}`,
    "Content-Type": "application/json"
  };

  if (foundryCallId) {
    headers["x-agent-foundry-call-id"] = foundryCallId;
  }

  const response = await fetch(`${projectEndpoint}/openai/v1/responses`, {
    method: "POST",
    headers,
    body: JSON.stringify({
      model: modelDeployment,
      instructions:
        "You are a concise, helpful TypeScript hosted agent running in Microsoft Foundry.",
      input: userInput,
      store: false
    }),
    signal
  });

  if (!response.ok) {
    const details = (await response.text()).slice(0, 2_000);
    throw new Error(`Foundry model request failed (${response.status}): ${details}`);
  }

  const payload: unknown = await response.json();
  const text = extractOutputText(payload);
  if (!text) {
    throw new Error("Foundry model response did not contain output text");
  }

  return { text, model: modelDeployment };
}
