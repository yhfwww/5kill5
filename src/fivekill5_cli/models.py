from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Any


@dataclass(frozen=True)
class SkillFile:
    skill_id: str
    version_id: str
    name: str
    sha256: str
    content: str | None = None
    object_key: str | None = None


@dataclass(frozen=True)
class ReleaseProfile:
    id: str
    name: str
    agent_type: str
    task_context: str


@dataclass(frozen=True)
class ApplyConfig:
    strategy: str
    target_path_hint: str


@dataclass(frozen=True)
class ReleaseManifest:
    release_id: str
    profile: ReleaseProfile
    skills: list[SkillFile]
    apply: ApplyConfig
    raw: dict[str, Any]

    @classmethod
    def from_dict(cls, data: dict[str, Any]) -> "ReleaseManifest":
        if data.get("managed_by") != "5kill5":
            raise ValueError("manifest is not managed by 5KILL5")

        profile_data = data.get("profile") or {}
        apply_data = data.get("apply") or {}
        skills_data = data.get("skills") or []

        skills = [
            SkillFile(
                skill_id=str(item.get("skill_id") or ""),
                version_id=str(item.get("version_id") or ""),
                name=str(item.get("name") or ""),
                sha256=str(item.get("sha256") or ""),
                content=item.get("content"),
                object_key=item.get("object_key"),
            )
            for item in skills_data
        ]
        skills = [skill for skill in skills if skill.name]

        if not skills:
            raise ValueError("manifest has no skills")

        return cls(
            release_id=str(data.get("release_id") or "unknown-release"),
            profile=ReleaseProfile(
                id=str(profile_data.get("id") or ""),
                name=str(profile_data.get("name") or "unknown-profile"),
                agent_type=str(profile_data.get("agent_type") or "generic"),
                task_context=str(profile_data.get("task_context") or ""),
            ),
            skills=skills,
            apply=ApplyConfig(
                strategy=str(apply_data.get("strategy") or "copy"),
                target_path_hint=str(apply_data.get("target_path_hint") or ""),
            ),
            raw=data,
        )

    @classmethod
    def from_path(cls, path: Path) -> "ReleaseManifest":
        import json

        with path.open("r", encoding="utf-8") as file:
            return cls.from_dict(json.load(file))
