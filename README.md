# Foundry TypeScript hosted agent

This sample is a portal-visible Microsoft Foundry Hosted Agent implemented as a custom TypeScript protocol adapter. It uses the OpenAI-compatible `responses` container protocol and keyless Microsoft Entra authentication.

## Runtime contract

- Listens on plain HTTP port `8088`.
- Returns readiness from `GET /readiness`.
- Handles JSON and SSE requests at `POST /responses`.
- Uses `DefaultAzureCredential` to call the configured Foundry model.
- Propagates `x-agent-foundry-call-id` when the platform supplies it.
- Cancels upstream work when the caller disconnects.
- Gracefully shuts down on `SIGTERM`.

The platform injects `FOUNDRY_PROJECT_ENDPOINT`. Configure the model with `FOUNDRY_MODEL_NAME` or `AZURE_AI_MODEL_DEPLOYMENT_NAME`.

## Local run

Authenticate with Azure CLI or another `DefaultAzureCredential` source, then set:

```powershell
$env:FOUNDRY_PROJECT_ENDPOINT = "https://<account>.services.ai.azure.com/api/projects/<project>"
$env:FOUNDRY_MODEL_NAME = "<model-deployment>"
npm ci
npm run build
npm start
```

The server starts on `http://localhost:8088`.

```powershell
$body = @{
  input = "Hello from Foundry"
  stream = $false
} | ConvertTo-Json

Invoke-RestMethod `
  -Method Post `
  -Uri http://localhost:8088/responses `
  -ContentType application/json `
  -Body $body
```

Set `stream` to `true` for an SSE event stream.

## Deploy

`azure.yaml` binds the container to the existing Foundry project and declares a hosted `responses 1.0.0` agent. The deployment uses an ACR remote build and applies the agent identity's `Foundry User` and `Cognitive Services OpenAI User` roles after deployment.

```powershell
azd provision --no-prompt
azd deploy foundry-typescript-hosted-agent-sample --no-prompt
azd ai agent show foundry-typescript-hosted-agent-sample --output json
azd ai agent invoke foundry-typescript-hosted-agent-sample "Hello"
```

The TypeScript ecosystem does not currently provide the official Foundry protocol adapter packages available for Python and .NET, so this sample implements the documented HTTP contract directly.
