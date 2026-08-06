---
name: Bug report
about: Report a bug in shadowaudit
title: '[BUG] '
labels: bug
assignees: ''
---

## Describe the bug

A clear and concise description of what the bug is.

## To reproduce

Steps to reproduce the behavior:

1. Run `shadowaudit --dir ... --framework ...`
2. See error / unexpected output

## Expected behavior

What you expected to happen.

## Actual behavior

What actually happened.

## Environment

- **shadowaudit version:** `shadowaudit --version`
- **Node.js version:** `node --version`
- **OS:** [e.g. Ubuntu 22.04, macOS 14, Windows 11]
- **Framework:** [express / fastapi / django]

## Command and output

```
Paste the full command you ran and its output here.
Include the scan output (redact any sensitive paths if needed).
```

## Scan target (if applicable)

- **Project:** [e.g. TryGhost/Ghost, your private repo]
- **Directory scanned:** [e.g. ./src]
- **Spec file:** [e.g. ./openapi.json, or "none"]
- **Config file:** [e.g. .shadowaudit.yml, or "none"]

## Additional context

Add any other context about the problem here:
- Is this a false positive or false negative?
- Does it reproduce on a minimal example?
- Any relevant config (`authPatterns`, `ignore`, etc.)?
