# shadowaudit

> Static API security scanner — finds undocumented and unauthenticated routes before they reach production

## The Problem
Developers spin up quick test endpoints and forget to remove them. These shadow APIs bypass documentation, skip auth middleware, and get deployed to production silently — invisible to network scanners, invisible to your security team.

## What shadowaudit does
- Scans your codebase for all actual route definitions
- Compares them against your OpenAPI/Swagger spec
- Flags any route missing from the documentation
- Detects whether auth middleware is applied
- Fails your CI/CD pipeline before the PR merges

## Supported Frameworks
- Express.js
- FastAPI
- Django
(More coming soon)

## Installation
npm install -g shadowaudit

## Usage
shadowaudit --dir ./src --spec ./openapi.json

## License
MIT
