from __future__ import annotations

import json
import os
import platform
import shutil
import time
from pathlib import Path
from typing import Annotated

import typer

from . import __version__
from .distribution import DistributionPlan, apply_manifest, plan_manifest, rollback_latest, safe_segment
from .models import ReleaseManifest

app = typer.Typer(
    name="5kill5",
    help="5KILL5 CLI: pull, plan, apply, and rollback published Skill releases.",
    no_args_is_help=True,
    rich_markup_mode="rich",
    pretty_exceptions_show_locals=False,
)
auth_app = typer.Typer(help="Authentication commands.", no_args_is_help=True)
device_app = typer.Typer(help="Device registration commands.", no_args_is_help=True)
targets_app = typer.Typer(help="Agent target path commands.", no_args_is_help=True)
cache_app = typer.Typer(help="Local cache commands.", no_args_is_help=True)

app.add_typer(auth_app, name="auth")
app.add_typer(device_app, name="device")
app.add_typer(targets_app, name="targets")
app.add_typer(cache_app, name="cache")


@app.callback()
def root(
    version: Annotated[
        bool,
        typer.Option("--version", help="Show the 5KILL5 CLI version and exit."),
    ] = False,
) -> None:
    if version:
        typer.echo(f"5kill5 {__version__}")
        raise typer.Exit()


@auth_app.command("login")
def auth_login() -> None:
    """Start the Device Code login flow and cache a scoped local token."""
    home = app_home()
    home.mkdir(parents=True, exist_ok=True)
    token_path = home / "token.json"
    token = {
        "token_type": "device_code_placeholder",
        "scope": "release:read apply:report",
        "created_at": int(time.time()),
    }
    write_json(token_path, token)
    typer.echo("Open https://app.5kill5.xyz/device")
    typer.echo(f"Enter code: {device_code()}")
    typer.echo(f"Token cache: {token_path}")


@auth_app.command("status")
def auth_status() -> None:
    """Show whether a local token exists."""
    token_path = app_home() / "token.json"
    typer.echo(f"authenticated: {token_path}" if token_path.exists() else "not authenticated")


@device_app.command("register")
def device_register(
    name: Annotated[
        str | None,
        typer.Option("--name", "-n", help="Human-readable device name."),
    ] = None,
) -> None:
    """Register the current device in local CLI config."""
    home = app_home()
    home.mkdir(parents=True, exist_ok=True)
    device_name = name or platform.node() or "current-device"
    device = {
        "name": device_name,
        "os": platform.system().lower(),
        "arch": platform.machine(),
        "registered_at": int(time.time()),
    }
    write_json(home / "device.json", device)
    typer.echo(f"registered device: {device_name}")


@targets_app.command("set")
def targets_set(
    agent: Annotated[
        str,
        typer.Option("--agent", "-a", help="Agent type, for example codex or generic."),
    ] = "generic",
    path: Annotated[
        Path,
        typer.Option("--path", "-p", help="Target skills directory for this Agent."),
    ] = ...,
) -> None:
    """Save the local target directory for an Agent adapter."""
    home = app_home()
    home.mkdir(parents=True, exist_ok=True)
    targets = read_targets()
    targets[agent] = str(path)
    write_json(home / "targets.json", targets)
    typer.echo(f"target saved: {agent} -> {path}")


@app.command("profiles")
def profiles_list(
    manifest_path: Annotated[
        Path | None,
        typer.Option("--manifest", "-m", exists=True, dir_okay=False, readable=True, help="Inspect a local release manifest."),
    ] = None,
    json_output: Annotated[
        bool,
        typer.Option("--json", help="Output machine-readable JSON."),
    ] = False,
) -> None:
    """List available profiles or inspect a local release manifest."""
    if manifest_path is None:
        typer.echo("cloud profile listing requires the hosted API; use --manifest to inspect a local release.")
        return

    manifest = ReleaseManifest.from_path(manifest_path)
    payload = {
        "profile": manifest.profile.name,
        "agent_type": manifest.profile.agent_type,
        "task_context": manifest.profile.task_context,
        "release_id": manifest.release_id,
        "skills": len(manifest.skills),
    }
    if json_output:
        typer.echo(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        typer.echo(f"{manifest.profile.name} [{manifest.profile.agent_type} / {manifest.profile.task_context}]")
        typer.echo(f"release: {manifest.release_id}")
        typer.echo(f"skills: {len(manifest.skills)}")


@app.command("pull")
def pull_manifest(
    profile: Annotated[
        str,
        typer.Option("--profile", "-p", help="Profile slug or name for the local cache path."),
    ] = "default",
    manifest_path: Annotated[
        Path,
        typer.Option("--manifest", "-m", exists=True, dir_okay=False, readable=True, help="Local manifest to cache until hosted API pull is wired."),
    ] = ...,
) -> None:
    """Cache a published release manifest locally."""
    cache_dir = app_home() / "cache" / "releases" / safe_segment(profile)
    cache_dir.mkdir(parents=True, exist_ok=True)
    shutil.copy2(manifest_path, cache_dir / "manifest.json")
    typer.echo(f"cached manifest for profile {profile}")


@app.command("plan")
def plan(
    manifest_path: Annotated[
        Path,
        typer.Option("--manifest", "-m", exists=True, dir_okay=False, readable=True, help="Published release manifest."),
    ] = ...,
    target: Annotated[
        Path | None,
        typer.Option("--target", "-t", file_okay=False, help="Agent skills directory. Falls back to targets config."),
    ] = None,
    json_output: Annotated[
        bool,
        typer.Option("--json", help="Output machine-readable JSON."),
    ] = False,
) -> None:
    """Preview local file changes for a release manifest."""
    manifest = ReleaseManifest.from_path(manifest_path)
    resolved_target = target or target_from_config()
    distribution_plan = plan_manifest(manifest, resolved_target)
    print_plan(distribution_plan, json_output=json_output)
    if distribution_plan.has_conflicts:
        raise typer.Exit(code=1)


@app.command("apply")
def apply(
    manifest_path: Annotated[
        Path,
        typer.Option("--manifest", "-m", exists=True, dir_okay=False, readable=True, help="Published release manifest."),
    ] = ...,
    target: Annotated[
        Path | None,
        typer.Option("--target", "-t", file_okay=False, help="Agent skills directory. Falls back to targets config."),
    ] = None,
    yes: Annotated[
        bool,
        typer.Option("--yes", "-y", help="Apply without an interactive confirmation prompt."),
    ] = False,
    json_output: Annotated[
        bool,
        typer.Option("--json", help="Output machine-readable JSON."),
    ] = False,
) -> None:
    """Apply a release manifest to an Agent target directory."""
    manifest = ReleaseManifest.from_path(manifest_path)
    resolved_target = target or target_from_config()
    preview = plan_manifest(manifest, resolved_target)
    if not json_output:
        print_plan(preview)
    if preview.has_conflicts:
        raise typer.BadParameter("apply stopped because the plan contains conflicts")
    if not yes:
        typer.confirm("Apply this plan?", abort=True)
    applied = apply_manifest(manifest, resolved_target)
    if json_output:
        payload = applied.as_dict()
        payload["applied"] = True
        typer.echo(json.dumps(payload, ensure_ascii=False, indent=2))
    else:
        typer.echo(f"applied {applied.writable_count} changes to {resolved_target}")


@app.command("status")
def status(
    target: Annotated[
        Path | None,
        typer.Option("--target", "-t", file_okay=False, help="Agent skills directory. Falls back to targets config."),
    ] = None,
    json_output: Annotated[
        bool,
        typer.Option("--json", help="Output machine-readable JSON."),
    ] = False,
) -> None:
    """Show current local apply state and managed Skill folders."""
    resolved_target = target or target_from_config()
    record_path = resolved_target / ".5kill5" / "current-manifest.json"
    managed = [
        entry.name
        for entry in sorted(resolved_target.iterdir()) if entry.is_dir() and (entry / ".5kill5.json").exists()
    ] if resolved_target.exists() else []
    record = read_json(record_path) if record_path.exists() else None
    payload = {"target": str(resolved_target), "record": record, "managed": managed}
    if json_output:
        typer.echo(json.dumps(payload, ensure_ascii=False, indent=2))
        return
    if record:
        typer.echo(json.dumps(record, ensure_ascii=False, indent=2))
    else:
        typer.echo(f"no 5KILL5 apply record in {resolved_target}")
    for name in managed:
        typer.echo(f"managed: {name}")


@app.command("rollback")
def rollback(
    target: Annotated[
        Path | None,
        typer.Option("--target", "-t", file_okay=False, help="Agent skills directory. Falls back to targets config."),
    ] = None,
) -> None:
    """Rollback the most recent local apply."""
    resolved_target = target or target_from_config()
    restored = rollback_latest(resolved_target)
    typer.echo(f"restored {restored} files")


@cache_app.command("clear")
def cache_clear() -> None:
    """Remove cached release manifests."""
    cache = app_home() / "cache"
    if cache.exists():
        shutil.rmtree(cache)
    typer.echo("cache cleared")


def print_plan(distribution_plan: DistributionPlan, *, json_output: bool = False) -> None:
    if json_output:
        typer.echo(json.dumps(distribution_plan.as_dict(), ensure_ascii=False, indent=2))
        return

    typer.echo(f"release: {distribution_plan.release_id}")
    typer.echo(f"target: {distribution_plan.target_dir}")
    typer.echo(f"{'action':<10}  {'skill':<28}  reason")
    for item in distribution_plan.items:
        typer.echo(f"{item.action.value:<10}  {item.skill_name:<28}  {item.reason}")


def app_home() -> Path:
    if value := os.environ.get("FIVEKILL5_HOME"):
        return Path(value)
    if value := os.environ.get("LOCALAPPDATA"):
        return Path(value) / "5kill5"
    if value := os.environ.get("HOME"):
        return Path(value) / ".config" / "5kill5"
    if value := os.environ.get("USERPROFILE"):
        return Path(value) / ".5kill5"
    raise typer.BadParameter("cannot determine application data directory; set FIVEKILL5_HOME")


def read_targets() -> dict[str, str]:
    path = app_home() / "targets.json"
    if not path.exists():
        return {}
    return read_json(path)


def target_from_config(agent: str = "codex") -> Path:
    targets = read_targets()
    if agent in targets:
        return Path(targets[agent])
    if targets:
        return Path(next(iter(targets.values())))
    raise typer.BadParameter("--target is required or configure targets set first")


def write_json(path: Path, value: object) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def read_json(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def device_code() -> str:
    seed = str(int(time.time()))[::-1].ljust(8, "0")
    return f"{seed[:4]}-{seed[4:8]}".upper()


def main() -> None:
    app()
