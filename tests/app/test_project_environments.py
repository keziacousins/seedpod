"""``config/environments.yml`` (DR-0059 decision 5): an absent file is no projects; a bad name stops startup."""

from __future__ import annotations

import pytest
from pydantic import ValidationError

from seedpod.app.factory import load_project_environments


def test_an_absent_file_is_no_project_environments(tmp_path):
    assert load_project_environments(tmp_path / "environments.yml") == ()


def test_the_file_lists_the_project_names(tmp_path):
    (tmp_path / "environments.yml").write_text("projects: [mapco, exampleco]\n")
    assert load_project_environments(tmp_path / "environments.yml") == ("mapco", "exampleco")


@pytest.mark.parametrize("body", ["projects: [Mapco]\n", "projects: ['a b']\n", "other: [x]\n"])
def test_a_bad_file_raises(tmp_path, body):
    (tmp_path / "environments.yml").write_text(body)
    with pytest.raises(ValidationError):
        load_project_environments(tmp_path / "environments.yml")
