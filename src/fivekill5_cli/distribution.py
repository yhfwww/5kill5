from __future__ import annotations

import hashlib
import json
import shutil
from dataclasses import dataclass
from datetime import datetime, timezone
from enum import Enum
from pathlib import Path

from .models import ReleaseManifest, SkillFile


class DistributionAction(str, Enum):
    ADD = "add"
    UPDATE = "update"
    SKIP = "skip"
    CONFLICT = "conflict"


@dataclass(frozen=True)
class PlannedSkill:
    action: DistributionAction
    skill_name: str
    target_file: Path
    reason: str


@dataclass(frozen=True)
class DistributionPlan:
    release_id: str
    target_dir: Path
    items: list[PlannedSkill]

    @property
    def has_conflicts(self) -> bool:
        return any(item.action == DistributionAction.CONFLICT for item in self.items)

    @property
    def writable_count(self) -> int:
        return sum(item.action in {DistributionAction.ADD, DistributionAction.UPDATE} for item in self.items)

    def as_dict(self) -> dict[str, object]:
        return {
            "release_id": self.release_id,
            "target_dir": str(self.target_dir),
            "has_conflicts": self.has_conflicts,
            "writable_count": self.writable_count,
            "items": [
                {
                    "action": item.action.value,
                    "skill_name": item.skill_name,
                    "target_file": str(item.target_file),
                    "reason": item.reason,
                }
                for item in self.items
            ],
        }


def plan_manifest(manifest: ReleaseManifest, target_dir: Path) -> DistributionPlan:
    items: list[PlannedSkill] = []

    for skill in manifest.skills:
        skill_dir = target_dir / safe_segment(skill.name)
        target_file = skill_dir / "SKILL.md"
        state_file = skill_dir / ".5kill5.json"

        if not target_file.exists():
            items.append(
                PlannedSkill(
                    action=DistributionAction.ADD,
                    skill_name=skill.name,
                    target_file=target_file,
                    reason="target file does not exist",
                )
            )
            continue

        if not state_file.exists():
            items.append(
                PlannedSkill(
                    action=DistributionAction.CONFLICT,
                    skill_name=skill.name,
                    target_file=target_file,
                    reason="existing file is not managed by 5KILL5",
                )
            )
            continue

        current_hash = sha256_text(target_file.read_text(encoding="utf-8"))
        previous_hash = read_state_hash(state_file)
        incoming_hash = incoming_content_hash(skill)

        if current_hash != previous_hash:
            items.append(
                PlannedSkill(
                    action=DistributionAction.CONFLICT,
                    skill_name=skill.name,
                    target_file=target_file,
                    reason="managed file changed locally; refusing overwrite",
                )
            )
        elif current_hash == incoming_hash:
            items.append(
                PlannedSkill(
                    action=DistributionAction.SKIP,
                    skill_name=skill.name,
                    target_file=target_file,
                    reason="already current",
                )
            )
        else:
            items.append(
                PlannedSkill(
                    action=DistributionAction.UPDATE,
                    skill_name=skill.name,
                    target_file=target_file,
                    reason="managed file hash matches previous release",
                )
            )

    return DistributionPlan(release_id=manifest.release_id, target_dir=target_dir, items=items)


def apply_manifest(manifest: ReleaseManifest, target_dir: Path) -> DistributionPlan:
    plan = plan_manifest(manifest, target_dir)
    if plan.has_conflicts:
        raise RuntimeError("apply plan contains conflicts")

    history_dir = target_dir / ".5kill5" / "history" / timestamp()
    history_dir.mkdir(parents=True, exist_ok=True)
    rollback_file = history_dir / "rollback.tsv"

    for item in plan.items:
        if item.action not in {DistributionAction.ADD, DistributionAction.UPDATE}:
            continue
        skill = next(skill for skill in manifest.skills if skill.name == item.skill_name)
        write_skill(skill, manifest, item.target_file, rollback_file)

    write_apply_record(manifest, target_dir, plan)
    return plan


def rollback_latest(target_dir: Path) -> int:
    history_root = target_dir / ".5kill5" / "history"
    if not history_root.exists():
        raise RuntimeError(f"no rollback history found in {history_root}")

    histories = sorted(path for path in history_root.iterdir() if path.is_dir())
    if not histories:
        raise RuntimeError(f"no rollback history found in {history_root}")

    rollback_file = histories[-1] / "rollback.tsv"
    restored = 0
    for line in rollback_file.read_text(encoding="utf-8").splitlines():
        target_raw, backup_raw = line.split("\t", 1)
        target = Path(target_raw)
        if backup_raw == "<created>":
            if target.exists():
                target.unlink()
                restored += 1
            continue

        shutil.copy2(backup_raw, target)
        restored += 1

    return restored


def write_skill(skill: SkillFile, manifest: ReleaseManifest, target_file: Path, rollback_file: Path) -> None:
    if skill.content is None:
        raise RuntimeError(f"skill {skill.name} does not include inline content; download object_key first")

    target_file.parent.mkdir(parents=True, exist_ok=True)
    rollback_file.parent.mkdir(parents=True, exist_ok=True)

    if target_file.exists():
        backup_path = rollback_file.parent / f"{safe_segment(skill.name)}.SKILL.md.bak"
        shutil.copy2(target_file, backup_path)
        backup = str(backup_path)
    else:
        backup = "<created>"

    with rollback_file.open("a", encoding="utf-8") as file:
        file.write(f"{target_file}\t{backup}\n")

    target_file.write_text(skill.content, encoding="utf-8")
    state = {
        "managed_by": "5kill5",
        "release_id": manifest.release_id,
        "profile": manifest.profile.name,
        "skill_id": skill.skill_id,
        "version_id": skill.version_id,
        "remote_sha256": skill.sha256,
        "source_sha256": incoming_content_hash(skill),
    }
    (target_file.parent / ".5kill5.json").write_text(
        json.dumps(state, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def write_apply_record(manifest: ReleaseManifest, target_dir: Path, plan: DistributionPlan) -> None:
    state_dir = target_dir / ".5kill5"
    state_dir.mkdir(parents=True, exist_ok=True)
    record = {
        "release_id": manifest.release_id,
        "profile": manifest.profile.name,
        "agent_type": manifest.profile.agent_type,
        "task_context": manifest.profile.task_context,
        "strategy": manifest.apply.strategy,
        "writable_count": plan.writable_count,
        "applied_at": datetime.now(timezone.utc).isoformat(),
    }
    (state_dir / "current-manifest.json").write_text(
        json.dumps(record, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def read_state_hash(path: Path) -> str:
    try:
        return str(json.loads(path.read_text(encoding="utf-8")).get("source_sha256") or "")
    except json.JSONDecodeError:
        return ""


def incoming_content_hash(skill: SkillFile) -> str:
    return sha256_text(skill.content) if skill.content is not None else skill.sha256


def sha256_text(value: str | None) -> str:
    return hashlib.sha256((value or "").encode("utf-8")).hexdigest()


def safe_segment(value: str) -> str:
    segment = "".join(char if char.isascii() and (char.isalnum() or char in "-_") else "-" for char in value)
    while "--" in segment:
        segment = segment.replace("--", "-")
    return segment.strip("-") or "skill"


def timestamp() -> str:
    return datetime.now(timezone.utc).strftime("%Y%m%d%H%M%S%f")
