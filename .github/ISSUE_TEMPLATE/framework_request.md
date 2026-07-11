---
name: Framework request
about: Request support for a new web framework
title: '[FRAMEWORK] Add support for '
labels: enhancement, framework
assignees: ''
---

## Framework

**Name:** [e.g. Koa, NestJS, Flask, Ruby on Rails, Spring Boot]
**Language:** [e.g. JavaScript, TypeScript, Python, Ruby, Java]
**Repo/Docs:** [link to official framework repo or docs]

## Route definition patterns

How does this framework define routes? Show examples of the patterns shadowaudit needs to detect.

### Pattern 1 — Direct route methods
```js
// Example route definition syntax for this framework
```

### Pattern 2 — Router/controller mounting
```js
// How routers/controllers are mounted with prefixes
```

### Pattern 3 — Decorator-based (if applicable)
```js
// If the framework uses decorators (e.g. NestJS, Spring)
```

### Pattern 4 — Chaining (if applicable)
```js
// If the framework supports method chaining
```

## Auth middleware patterns

How does this framework typically apply authentication? List common patterns:

- `authMiddleware`
- `@UseGuards(AuthGuard)` (decorator-based)
- `Depends(get_current_user)`
- Other patterns specific to this framework

## Path parameter syntax

What syntax does this framework use for path parameters?

- Express: `/users/:id`
- FastAPI/Django: `/users/{id}`
- This framework: [?]

## File structure

What files does this framework typically store routes in?

- Express: any `.js`/`.ts` file
- FastAPI: any `.py` file
- Django: `urls.py` files
- This framework: [?]

## Auto-detection

How can shadowaudit auto-detect projects using this framework?

- Express: `package.json` exists
- FastAPI: `requirements.txt` contains `fastapi`
- This framework: [?]

## Real-world test target

Suggest a well-known open-source project that uses this framework for testing:

- [e.g. https://github.com/nestjs/nest]

## Would you be willing to implement this?

- [ ] Yes, I can submit a PR (see CONTRIBUTING.md for the scanner pattern)
- [ ] Maybe, I'd need guidance
- [ ] No, just requesting support

## Additional context

Any other details about the framework's routing system, quirks, or edge cases.
