"""``seedpod/api/routers/keys.py`` -- Round 6, api-features component. Thin HTTP
over ``ApiKeyService`` (``seedpod/app/services/api_key_service.py``, an
already-committed/tested component -- ``create_api_key`` is the exact conftest-
pinned contract ``tests/conftest.py``'s ``make_auth_headers`` already exercises).

Salvaged request/response shapes from ``reference-code/seedpod/seedpod/api/
auth.py`` (``create_api_key`` :73, ``list_api_keys`` :143, ``get_api_key`` :185,
``revoke_api_key`` :222, ``update_api_key`` :257), adapted to v2:

- Every route here is gated behind the bare ``"*"`` super-wildcard (v1's
  ``admin:*`` on every ``/keys``/``/permissions`` route, translated per
  ``seedpod/api/permissions.py``'s own docstring -- this catalog has no
  dedicated ``keys:*`` scope, matching v1's own "admin only" design, not a v2
  gap).
- ``permissions`` is a JSON **list** of granted permission strings end to end
  (request AND response) -- v1's ``dict[str, bool]`` shape is NOT ported
  (``ApiKeyService``'s own docstring: "not a bug pin... per this round's brief").
- ``GET /api/keys`` returns ``{"keys": [...]}`` (DR-0017's uniform collection
  envelope; v1 returned a bare array).
- ``POST /api/keys`` returns the plaintext ``api_key`` FLAT alongside the key's
  own metadata fields (v1 nested metadata under a ``key_info`` sub-object) --
  matches this package's own established flattening precedent
  (``seedpod/api/routers/deployments.py``'s ``POST /api/deployment-preview``,
  "flat at the top level... no v1 wrapper to preserve"); ui-contract's own
  obligation is only ``response.api_key``, satisfied either way, and flat is
  simpler for the SPA to consume alongside the rest of this package's DTOs.
- ``permissions`` are NOT mutable via ``PATCH`` (v1's own module docstring:
  "Permissions are immutable. To change permissions, create a new key and
  revoke the old one.") -- carried forward verbatim, not a v2 narrowing.
- DR-0054: every route here also needs an ``'all'``-scoped key, and ``POST`` refuses
  an environment name that secrets and deployments would not accept.
- DR-0069: a change that would leave no usable admin key is a 409.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path, Request, status
from pydantic import AfterValidator, AwareDatetime, BaseModel, Field, StringConstraints

from seedpod.api.auth import require_permission
from seedpod.api.deps import get_app
from seedpod.api.permissions import AVAILABLE_PERMISSIONS
from seedpod.app.services.api_key_service import ApiKeyNotFound, LastAdminKey
from seedpod.core.environment_scope import ALL_ENVIRONMENTS
from seedpod.core.errors import PermanentError
from seedpod.data.repositories import ApiKeyRow

__all__ = ["router"]

router = APIRouter(prefix="/keys", tags=["keys"])


# The largest id SQLite can hold. Above it the lookup itself fails.
KeyId = Annotated[int, Path(ge=1, le=2**63 - 1)]
_MAX_EXPIRES_HOURS = 100 * 365 * 24  # a century: far past any real use, and far inside what a datetime holds


def _known_permission(value: str) -> str:
    if value not in AVAILABLE_PERMISSIONS:
        raise ValueError(f"unknown permission {value!r}; GET /api/permissions lists them")
    return value


def _in_utc(value: datetime) -> datetime:
    """The database holds UTC, and a time at either end of the calendar may have none."""
    try:
        return value.astimezone(UTC)
    except OverflowError as exc:
        raise ValueError("this time is out of range") from exc


class CreateApiKeyRequest(BaseModel):
    username: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1)]
    environment: str | None = None
    permissions: list[Annotated[str, AfterValidator(_known_permission)]] = Field(default_factory=list)
    expires_hours: float | None = Field(default=None, gt=0, le=_MAX_EXPIRES_HOURS, allow_inf_nan=False)
    description: str | None = None


class UpdateApiKeyRequest(BaseModel):
    description: str | None = None
    expires_at: Annotated[AwareDatetime, AfterValidator(_in_utc)] | None = None


def _serialize(row: ApiKeyRow, *, now: datetime) -> dict[str, Any]:
    is_valid = row.is_active and (row.expires_at is None or row.expires_at > now)
    return {
        "id": row.id,
        "username": row.username,
        "environment": row.environment,
        "permissions": list(row.permissions),
        "is_active": row.is_active,
        "is_valid": is_valid,
        "description": row.description,
        "created_by": row.created_by,
        "created_at": row.created_at.isoformat(),
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
        "last_used_at": row.last_used_at.isoformat() if row.last_used_at else None,
    }


@router.get("")
async def list_keys(
    request: Request,
    active_only: bool = False,
    username: str | None = None,
    environment: str | None = None,
    _api_key=Depends(require_permission("*", all_environments=True)),  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    rows = await app.services.api_keys.list(username=username, environment=environment, active_only=active_only)
    now = app.clock.now()
    return {"keys": [_serialize(r, now=now) for r in rows]}


@router.get("/{key_id}")
async def get_key(
    key_id: KeyId, request: Request, _api_key=Depends(require_permission("*", all_environments=True))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    try:
        row = await app.services.api_keys.get(key_id)
    except ApiKeyNotFound as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    return _serialize(row, now=app.clock.now())


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_key(
    body: CreateApiKeyRequest, request: Request, api_key=Depends(require_permission("*", all_environments=True))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    if body.environment is not None and body.environment != ALL_ENVIRONMENTS:
        # DR-0054: a misspelt environment ("prod") would make a key that matches
        # nothing. The names are the ones secrets and deployments already accept.
        try:
            app.crypto.key_class_for_environment(body.environment)
        except PermanentError as exc:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"unknown environment {body.environment!r}; use 'all' or a known environment",
            ) from exc
    row, plaintext = await app.services.api_keys.create_api_key(
        username=body.username, environment=body.environment, permissions=body.permissions,
        expires_hours=body.expires_hours, description=body.description, created_by=api_key.username,
    )
    return {"api_key": plaintext, **_serialize(row, now=app.clock.now())}


@router.patch("/{key_id}")
async def update_key(
    key_id: KeyId, body: UpdateApiKeyRequest, request: Request, _api_key=Depends(require_permission("*", all_environments=True))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    try:
        row = await app.services.api_keys.update(key_id, description=body.description, expires_at=body.expires_at)
    except ApiKeyNotFound as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except LastAdminKey as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    return _serialize(row, now=app.clock.now())


@router.delete("/{key_id}")
async def revoke_key(
    key_id: KeyId, request: Request, _api_key=Depends(require_permission("*", all_environments=True))  # noqa: B008
) -> dict[str, Any]:
    app = get_app(request)
    try:
        revoked = await app.services.api_keys.revoke(key_id)
    except LastAdminKey as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    if not revoked:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=f"api key {key_id} not found")
    return {"id": key_id, "status": "revoked"}
