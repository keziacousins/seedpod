"""The seedpod version: the one in ``pyproject.toml``, read from the installed package (DR-0060
decision 1). There is no other copy. "unknown" when the package metadata is missing, so a caller
that only reports the version never fails on it."""

from __future__ import annotations

from importlib.metadata import PackageNotFoundError, version

__all__ = ["seedpod_version"]


def seedpod_version() -> str:
    try:
        return version("seedpod")
    except PackageNotFoundError:
        return "unknown"
