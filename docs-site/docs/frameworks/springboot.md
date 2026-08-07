---
id: springboot
title: Spring Boot
sidebar_position: 7
description: shadowaudit scans Spring Boot routes via @RestController and @GetMapping/@PostMapping annotation matching — detects class-level @RequestMapping prefixes, Spring Security @PreAuthorize/@Secured auth, and class-level auth inheritance.
---

# Spring Boot scanner

shadowaudit's Spring Boot scanner (v1.1.0+) uses **line-based annotation pattern matching** to extract route definitions from `.java` files. It parses both class-level `@RequestMapping` (base path prefix) and method-level `@GetMapping`/`@PostMapping`/etc., combining them into the full route path.

## How it works

The scanner makes a single pass over each `.java` file:

1. **Find controller classes** — looks for `@RestController` or `@Controller` annotations
2. **Extract class-level annotations** — scans the annotation block (above and below `@RestController`) for `@RequestMapping` (base path) and class-level auth annotations (`@PreAuthorize`, `@Secured`, etc.)
3. **Scan method-level routes** — walks the class body looking for `@GetMapping`, `@PostMapping`, `@PutMapping`, `@DeleteMapping`, `@PatchMapping`, or `@RequestMapping` (with `method=` parameter)
4. **Detect method-level auth** — scans the annotation block around each route annotation (both above and below) for `@PreAuthorize`, `@Secured`, `@RolesAllowed`, etc.
5. **Combine** — class-level base path + method-level path = full route. Class-level auth + method-level auth = auth status.

Files are filtered before parsing — only files containing `@RestController`, `@Controller`, or any of the route annotations are parsed. Services, repositories, and other Spring beans are skipped (massive speedup on large projects).

## Auto-detection

Spring Boot is auto-detected via:
- `pom.xml` containing `spring-boot-starter-web` or `spring-boot-starter-webflux`
- `build.gradle` or `build.gradle.kts` containing `spring-boot-starter-web` or `org.springframework.boot`

You can also force it with `--framework springboot`.

## Detected patterns

### Pattern 1 — Basic @RestController with @GetMapping

```java
package com.example.demo;

import org.springframework.web.bind.annotation.*;

@RestController
public class UserController {

    @GetMapping("/users")
    public List<User> getUsers() {
        return userRepository.findAll();
    }
}
```

Detected routes:
- `GET /users`

### Pattern 2 — All five shortcut method annotations

```java
@RestController
public class MultiMethodController {

    @GetMapping("/items")
    public List<Item> list() { return null; }

    @PostMapping("/items")
    public Item create(@RequestBody Item item) { return null; }

    @PutMapping("/items/{id}")
    public Item update(@PathVariable Long id, @RequestBody Item item) { return null; }

    @DeleteMapping("/items/{id}")
    public void delete(@PathVariable Long id) { }

    @PatchMapping("/items/{id}")
    public Item patch(@PathVariable Long id) { return null; }
}
```

Detected routes:
- `GET /items`
- `POST /items`
- `PUT /items/{id}`
- `DELETE /items/{id}`
- `PATCH /items/{id}`

### Pattern 3 — Class-level @RequestMapping (base path)

```java
@RestController
@RequestMapping("/api/v1")
public class ApiController {

    @GetMapping("/users")
    public List<User> users() { return null; }

    @GetMapping("/products")
    public List<Product> products() { return null; }
}
```

Detected routes:
- `GET /api/v1/users`
- `GET /api/v1/products`

### Pattern 4 — @RequestMapping with explicit method

```java
@RestController
public class ExplicitMethodController {

    @RequestMapping(value = "/explicit", method = RequestMethod.GET)
    public String get() { return "ok"; }

    @RequestMapping(value = "/explicit", method = RequestMethod.POST)
    public String post() { return "ok"; }
}
```

Detected routes:
- `GET /explicit`
- `POST /explicit`

### Pattern 5 — Bare @RequestMapping (all methods)

```java
@RestController
public class GenericController {

    @RequestMapping("/generic")
    public String handle() { return "ok"; }
}
```

Detected routes:
- `ANY /generic` (matched against any documented method)

## Auth detection

The scanner detects Spring Security auth via method-level and class-level annotations:

### Method-level auth (@PreAuthorize)

```java
@RestController
public class SecureController {

    @GetMapping("/admin")
    @PreAuthorize("hasRole('ADMIN')")
    public AdminData getAdmin() { return null; }

    @GetMapping("/public")
    public PublicData getPublic() { return null; }
}
```

- `GET /admin` → `[auth]` (has `@PreAuthorize`)
- `GET /public` → `[no auth]`

Annotations can appear above OR below the route annotation — both are detected.

### Class-level auth (inheritance)

```java
@RestController
@PreAuthorize("hasRole('ADMIN')")
public class AdminController {

    @GetMapping("/admin/users")
    public List<User> users() { return null; }

    @GetMapping("/admin/settings")
    public Settings settings() { return null; }
}
```

Both routes inherit auth from the class-level `@PreAuthorize`:
- `GET /admin/users` → `[auth]`
- `GET /admin/settings` → `[auth]`

### Supported auth annotations

- `@PreAuthorize` (Spring Security — SpEL-based)
- `@PostAuthorize` (Spring Security — post-check SpEL)
- `@Secured` (Spring Security — role-based)
- `@RolesAllowed` (JSR-250 — equivalent to `@Secured`)
- `@RequiresAuthentication` (Apache Shiro)
- `@Authenticated` (custom — common in Spring apps)
- Plus any user-configured patterns via `.shadowaudit.yml`

## Path syntax

Spring Boot path parameters use `{param}` syntax, which matches OpenAPI directly — no conversion needed:

```java
@GetMapping("/users/{id}/posts/{postId}")
public List<Post> getUserPosts(@PathVariable Long id, @PathVariable Long postId) { ... }
```

Detected path: `/users/{id}/posts/{postId}`

## Path combination rules

The scanner combines class-level and method-level paths:

| Class-level | Method-level | Result |
|-------------|--------------|--------|
| (none) | `/users` | `/users` |
| `/api` | `/users` | `/api/users` |
| `/api/` | `/users` | `/api/users` |
| `/api` | (none) | `/api` |
| `/api` | `/` | `/api` |
| (none) | (none) | `/` |

## CI integration

### GitHub Actions

```yaml
- uses: darkmaster0345/shadow-Audit@v1.0.5
  with:
    dir: './src'
    spec: './openapi.json'
    framework: 'springboot'
    fail-on: 'critical'
```

### GitLab CI

```yaml
# .gitlab-ci.yml
shadowaudit:
  image: node:20
  script:
    - npm ci
    - npx shadowaudit --dir ./src --spec ./openapi.json --framework springboot --fail-on critical
```

## Limitations

- **SecurityFilterChain not parsed**: Routes that rely solely on Spring Security's `SecurityFilterChain` bean (URL-pattern-based auth in `@Configuration` classes) will be marked as `[no auth]`. Workaround: use method-level annotations (`@PreAuthorize`, `@Secured`) for accurate detection.
- **Spring Data REST not parsed**: Repositories annotated with `@RepositoryRestResource` auto-expose `/entities` endpoints — these are not yet detected.
- **Multiple paths per annotation**: `@GetMapping({"/users", "/people"})` only extracts the first path (`/users`).
- **No `@Controller` view routes**: `@Controller` (without `@ResponseBody`) returns view names, not data — these are still detected as routes since they're endpoints, but their semantics differ from REST APIs.
