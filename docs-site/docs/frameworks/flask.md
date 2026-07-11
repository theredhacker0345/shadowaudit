---
id: flask
title: Flask
sidebar_position: 4
description: Flask framework support is coming soon to shadowaudit — track progress and request early access.
---

# Flask

:::caution Coming Soon
Flask scanner support is not yet implemented. We're tracking it as a future enhancement.
:::

## Planned support

shadowaudit will detect Flask route patterns:

### Pattern 1 — `@app.route()` decorator

```python
from flask import Flask

app = Flask(__name__)

@app.route('/users')
def get_users():
    return []

@app.route('/users/<id>', methods=['GET', 'POST'])
def user(id):
    pass
```

### Pattern 2 — `Blueprint` routes

```python
from flask import Blueprint

bp = Blueprint('api', __name__, url_prefix='/api/v1')

@bp.route('/products')
def list_products():
    pass
```

## Track progress

- ⭐ Star the [repo](https://github.com/darkmaster0345/shadow-Audit) to get notified
- 💬 Open a [framework request issue](https://github.com/darkmaster0345/shadow-Audit/issues/new?assignees=&labels=enhancement%2Cframework&template=framework_request.md) to request early access
- 🛠️ See [CONTRIBUTING.md](https://github.com/darkmaster0345/shadow-Audit/blob/main/CONTRIBUTING.md) if you'd like to implement the Flask scanner yourself

## Workaround

Until Flask support ships, you can use the FastAPI scanner — it detects `@app.get()` / `@app.post()` decorator patterns which are similar to Flask's `@app.route()`. However, Flask's `<id>` path parameter syntax (vs FastAPI's `{id}`) won't be converted correctly.
