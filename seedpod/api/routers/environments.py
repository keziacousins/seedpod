"""``GET /api/environments`` -- the environment names the UI offers (DR-0059 decision 5).

The built-in names and the project names from ``config/environments.yml``, with each one's key
class. A key scoped to one environment sees only that one (DR-0054). Any valid key may ask: the
names are not secret, and every form that takes an environment needs them.
"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, Request

from seedpod.api.auth import get_current_api_key
from seedpod.api.deps import get_app
from seedpod.core.environment_scope import environment_admits

__all__ = ["router"]

router = APIRouter(tags=["environments"])


@router.get("/environments")
async def list_environments(request: Request, api_key=Depends(get_current_api_key)) -> dict[str, Any]:  # noqa: B008
    crypto = get_app(request).crypto
    return {
        "environments": [
            {"name": name, "key_class": key_class}
            for name, key_class in crypto.environments.items()
            if environment_admits(api_key.environment, name)
        ]
    }
