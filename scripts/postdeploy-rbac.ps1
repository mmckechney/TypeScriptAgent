$ErrorActionPreference = "Stop"

$serviceName = "foundry-typescript-hosted-agent-sample"
$agent = azd ai agent show $serviceName --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) {
    throw "Unable to read the deployed hosted agent."
}

function Find-AgentPrincipalIds {
    param(
        [Parameter(Mandatory)]
        [object] $Node,
        [string] $Path = ""
    )

    if ($null -eq $Node) {
        return
    }

    if ($Node -is [System.Collections.IEnumerable] -and $Node -isnot [string]) {
        foreach ($item in $Node) {
            Find-AgentPrincipalIds -Node $item -Path $Path
        }
        return
    }

    foreach ($property in $Node.PSObject.Properties) {
        $propertyPath = if ($Path) { "$Path.$($property.Name)" } else { $property.Name }
        if (
            $property.Name -match "^principal_?id$" -and
            $propertyPath -match "(?i)(instance|blueprint)" -and
            $property.Value -match "^[0-9a-fA-F-]{36}$"
        ) {
            $property.Value
        }

        if ($property.Value -isnot [string] -and $null -ne $property.Value) {
            Find-AgentPrincipalIds -Node $property.Value -Path $propertyPath
        }
    }
}

$principalIds = @(Find-AgentPrincipalIds -Node $agent | Sort-Object -Unique)
if ($principalIds.Count -eq 0) {
    throw "The hosted instance and blueprint managed identities were not present in agent metadata."
}

$values = azd env get-values --output json | ConvertFrom-Json
if ($LASTEXITCODE -ne 0) {
    throw "Unable to read the active azd environment."
}

$scope = "/subscriptions/$($values.AZURE_SUBSCRIPTION_ID)/resourceGroups/$($values.AZURE_RESOURCE_GROUP)/providers/Microsoft.CognitiveServices/accounts/$($values.AZURE_AI_ACCOUNT_NAME)"
$roles = @("Foundry User", "Cognitive Services OpenAI User")

foreach ($principalId in $principalIds) {
    foreach ($role in $roles) {
        $existing = az role assignment list `
            --assignee-object-id $principalId `
            --scope $scope `
            --role $role `
            --query "[0].id" `
            --output tsv

        if ($LASTEXITCODE -ne 0) {
            throw "Unable to check role '$role' for principal '$principalId'."
        }

        if (-not $existing) {
            az role assignment create `
                --assignee-object-id $principalId `
                --assignee-principal-type ServicePrincipal `
                --scope $scope `
                --role $role `
                --output none

            if ($LASTEXITCODE -ne 0) {
                throw "Unable to assign role '$role' to principal '$principalId'."
            }
        }
    }
}

Write-Host "Foundry RBAC is configured for $($principalIds.Count) hosted-agent identities."
