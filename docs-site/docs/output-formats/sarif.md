---
id: sarif
title: SARIF 2.1.0
sidebar_position: 3
description: shadowaudit SARIF 2.1.0 output — industry-standard security format for shadow API findings.
---

# SARIF 2.1.0 output

SARIF (Static Analysis Results Interchange Format) is the industry-standard format for static analysis tools. Use `--format sarif` for Azure DevOps, SonarQube, GitHub Code Scanning, and other security dashboard integrations.

## Usage

```bash
shadowaudit --dir ./src --spec openapi.json --format sarif > shadowaudit.sarif
```

## Rule mapping

shadowaudit maps findings to two SARIF rules:

| Rule ID | Severity | SARIF Level | Description |
|---------|----------|-------------|-------------|
| `SHADOW001` | CRITICAL | `error` | Undocumented route with no authentication |
| `SHADOW002` | HIGH | `warning` | Undocumented route with authentication present |
| `SHADOW002` | INFO | `note` | Informational finding |

## SARIF structure

```json
{
  "$schema": "https://json.schemastore.org/sarif-2.1.0.json",
  "version": "2.1.0",
  "runs": [
    {
      "tool": {
        "driver": {
          "name": "shadowaudit",
          "version": "1.0.5",
          "informationUri": "https://gitlab.com/theredhacker0345/shadowaudit",
          "rules": [
            {
              "id": "SHADOW001",
              "name": "UndocumentedUnauthenticatedRoute",
              "shortDescription": {
                "text": "Undocumented route with no authentication"
              },
              "defaultConfiguration": { "level": "error" }
            },
            {
              "id": "SHADOW002",
              "name": "UndocumentedAuthenticatedRoute",
              "shortDescription": {
                "text": "Undocumented route with authentication present"
              },
              "defaultConfiguration": { "level": "warning" }
            }
          ]
        }
      },
      "results": [
        {
          "ruleId": "SHADOW001",
          "level": "error",
          "message": {
            "text": "Undocumented route with no authentication middleware detected"
          },
          "locations": [
            {
              "physicalLocation": {
                "artifactLocation": {
                  "uri": "routes.js",
                  "uriBaseId": "%SRCROOT%"
                },
                "region": {
                  "startLine": 21
                }
              }
            }
          ]
        }
      ]
    }
  ]
}
```

## CI integration

Upload the SARIF file as a CI artifact for downstream security dashboards:

```yaml
# .gitlab-ci.yml
shadowaudit:
  image: node:20
  script:
    - npm ci
    - npx shadowaudit --dir ./src --spec ./openapi.json --format sarif > shadowaudit.sarif
  artifacts:
    paths:
      - shadowaudit.sarif
    when: always
```

The SARIF file can then be consumed by:
- **Azure DevOps** — Code Scanning extension
- **SonarQube** — SARIF importer plugin
- **DefectDojo** — SARIF importer
- **OWASP DepTrack** — SARIF ingestion
- **Any SARIF-compatible dashboard**

Each finding includes:
- File location (clickable to the exact line)
- Severity (error/warning)
- Rule description
- Remediation guidance
