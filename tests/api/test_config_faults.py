"""Broken files in ``config/``: what the config routes and a rules reload answer (DR-0070).
The real app over ``httpx.ASGITransport``, on a copy of the config tree that a test can damage."""

from __future__ import annotations

import shutil

import pytest

RULES = "deployment-rules.yml"
HEAD = "valid_actions: [create_ephemeral, no_action]\n"
RULE = "  - {name: one, branch_pattern: main, action: no_action}\n"


@pytest.fixture
def test_config_dir(test_config_dir, tmp_path):
    """The shared tree is for the whole session, so each test here damages its own copy."""
    return shutil.copytree(test_config_dir, tmp_path / "config")


# --- profiles ---


@pytest.mark.parametrize(
    "content",
    [b"a: [", b"services: [a, b]", b"plain text", b"- a", b"\xff\xfe\x00", b"services: {a: text}",
     b"environment_variables:", b"false", b"[]"],
)
async def test_one_broken_profile_does_not_hide_the_others(client, auth_headers, test_config_dir, content):
    before = (await client.get("/api/config/deployment-profiles", headers=auth_headers)).json()
    (test_config_dir / "deployment-profiles" / "damaged.yml").write_bytes(content)

    response = await client.get("/api/config/deployment-profiles", headers=auth_headers)
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["deployment_profiles"] == before["deployment_profiles"]
    assert body["count"] == before["count"]
    assert list(body["broken"]) == ["damaged"]
    assert body["broken"]["damaged"]
    assert str(test_config_dir) not in body["broken"]["damaged"]

    one = await client.get("/api/config/deployment-profiles/damaged", headers=auth_headers)
    assert one.status_code == 422, one.text
    assert "damaged" in one.json()["detail"]


async def test_no_broken_profile_is_an_empty_map(client, auth_headers):
    assert (await client.get("/api/config/deployment-profiles", headers=auth_headers)).json()["broken"] == {}


# --- rules ---


@pytest.mark.parametrize(
    "text",
    ["defaults:\nrules:\n" + RULE, "defaults: {ephemeral: }\nrules:\n" + RULE,
     "rules:\n  - {name: one, branch_pattern: main, action: create_ephemeral, config: }\n", "rules:\n"],
)
async def test_an_empty_key_reads_as_nothing(client, auth_headers, test_config_dir, text):
    (test_config_dir / RULES).write_text(HEAD + text)
    assert (await client.post("/api/rules/reload", headers=auth_headers)).status_code == 200
    assert (await client.get("/api/config/rules", headers=auth_headers)).status_code == 200
    update = {"repo": "exampleco-core", "branch": "main", "image": "x:1", "commit": "c"}
    assert (await client.post("/api/version-update", headers=auth_headers, json=update)).status_code == 200


@pytest.mark.parametrize(
    ("content", "reason"),
    [
        (b"rules: [foo]", "rule 1"),
        (b"\xff\xfe\x00", "UTF-8"),
        (b"rules: {a: b}", "rules"),
        (b"rules: 5", "rules"),
        (b"defaults: [a]", "defaults"),
        (b"defaults: {ephemeral: 5}", "ephemeral"),
        (b"rules: [{name: a, branch_pattern: main, action: no_action, config: [x]}]", "config"),
        (b"rules: [{name: a, branch_pattern: [1], action: no_action}]", "branch_pattern"),
        (b"rules: [{name: a, branch_pattern: main, repo_patterns: [1], action: no_action}]", "repo_patterns"),
        (b"rules: [{name: a, branch_pattern: main, tag_pattern: 1, action: no_action}]", "tag_pattern"),
        (HEAD.encode() + b"rules:\n" + RULE.encode() * 2, "'one'"),
    ],
)
async def test_a_reload_that_is_refused_says_why_and_keeps_the_rules(
    client, auth_headers, test_config_dir, content, reason
):
    before = (await client.get("/api/config/rules", headers=auth_headers)).json()
    (test_config_dir / RULES).write_bytes(content)
    response = await client.post("/api/rules/reload", headers=auth_headers)
    assert response.status_code == 400, response.text
    assert reason in response.json()["detail"]
    assert (await client.get("/api/config/rules", headers=auth_headers)).json() == before


async def test_a_missing_rules_file_is_refused(client, auth_headers, test_config_dir):
    (test_config_dir / RULES).unlink()
    assert (await client.post("/api/rules/reload", headers=auth_headers)).status_code == 400
