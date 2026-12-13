from __future__ import annotations

import json
from pathlib import Path

from typer.testing import CliRunner

from fivekill5_cli.main import app


runner = CliRunner()
fixture = Path(__file__).resolve().parents[1] / "fixtures" / "demo-release.json"


def test_plan_apply_status_and_rollback(tmp_path, monkeypatch):
    home = tmp_path / "home"
    target = tmp_path / "skills"
    monkeypatch.setenv("FIVEKILL5_HOME", str(home))

    plan = runner.invoke(app, ["plan", "--manifest", str(fixture), "--target", str(target)])
    assert plan.exit_code == 0, plan.output
    assert "add" in plan.output
    assert "code-review" in plan.output

    apply = runner.invoke(app, ["apply", "--manifest", str(fixture), "--target", str(target), "--yes"])
    assert apply.exit_code == 0, apply.output
    assert (target / "code-review" / "SKILL.md").exists()
    assert (target / "code-review" / ".5kill5.json").exists()

    status = runner.invoke(app, ["status", "--target", str(target), "--json"])
    assert status.exit_code == 0, status.output
    payload = json.loads(status.output)
    assert payload["managed"] == ["code-review"]

    rollback = runner.invoke(app, ["rollback", "--target", str(target)])
    assert rollback.exit_code == 0, rollback.output
    assert not (target / "code-review" / "SKILL.md").exists()


def test_auth_device_and_targets_use_config_home(tmp_path, monkeypatch):
    home = tmp_path / "home"
    target = tmp_path / "skills"
    monkeypatch.setenv("FIVEKILL5_HOME", str(home))

    auth = runner.invoke(app, ["auth", "login"])
    assert auth.exit_code == 0, auth.output
    assert (home / "token.json").exists()

    device = runner.invoke(app, ["device", "register", "--name", "Windows workstation"])
    assert device.exit_code == 0, device.output
    assert json.loads((home / "device.json").read_text(encoding="utf-8"))["name"] == "Windows workstation"

    targets = runner.invoke(app, ["targets", "set", "--agent", "codex", "--path", str(target)])
    assert targets.exit_code == 0, targets.output
    assert json.loads((home / "targets.json").read_text(encoding="utf-8"))["codex"] == str(target)
