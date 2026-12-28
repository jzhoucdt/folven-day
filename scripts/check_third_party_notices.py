#!/usr/bin/env python3
"""Verify THIRD_PARTY_NOTICES.md completeness against project manifests.

Runs offline using only the Python standard library so CI can fail pull requests
when required license texts, upstream NOTICE blocks, runtime dependencies, or
copyright notices are missing.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import tomllib
from pathlib import Path

REQUIRED_HEADINGS_AND_GUARDRAILS = [
    ("# Third-Party Notices / 第三方开源声明", "Bilingual top-level heading"),
    ("## Project License Notice / 项目许可证说明", "Bilingual project license heading"),
    ("GNU Affero General Public License v3.0 (AGPL-3.0)", "AGPL-3.0 project license notice"),
    ("## Core Open-Source Architecture Overview / 核心开源架构概览", "Bilingual architecture overview heading"),
    ("## Third-Party Open-Source Dependencies / 第三方开源依赖明细", "Bilingual dependencies heading"),
    ("## License Compatibility & Attribution Notes / 许可证兼容性与致谢说明", "Bilingual compatibility heading"),
    ("pillow-avif-plugin` 1.6.0", "pillow-avif-plugin 1.6.0 discrepancy note"),
]

REQUIRED_LICENSE_TEXTS: dict[str, list[str]] = {
    "Apache-2.0": [
        "Apache License",
        "Version 2.0, January 2004",
        "1. Definitions.",
        "9. Accepting Warranty or Additional Liability.",
        "END OF TERMS AND CONDITIONS",
    ],
    "BSD-2-Clause": [
        "BSD-2-Clause",
        "Redistribution and use in source and binary forms, with or without",
        "Redistributions of source code must retain the above copyright notice",
        "Redistributions in binary form must reproduce the above copyright notice",
    ],
    "BSD-3-Clause": [
        "BSD-3-Clause",
        "Neither the name of the copyright holder nor the names of its contributors",
    ],
    "ISC": [
        "ISC License",
        "Permission to use, copy, modify, and/or distribute this software for any",
    ],
    "MIT": [
        "Permission is hereby granted, free of charge, to any person obtaining a copy",
        'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
    ],
    "MIT-CMU": [
        "MIT-CMU",
        "By obtaining, using, and/or copying this software and/or its associated",
        "Permission to use, copy, modify and distribute this software and its",
    ],
    "Unicode-3.0": [
        "UNICODE LICENSE V3",
        "NOTICE TO USER: Carefully read the following legal agreement.",
        "Unicode, Inc.",
    ],
    "CDLA-Permissive-2.0": [
        "Community Data License Agreement - Permissive - Version 2.0",
        "1. Provision of the Data",
        "5. Definitions",
    ],
}

REQUIRED_NOTICE_BLOCKS: dict[str, list[str]] = {
    "Apache Cordova 10.1.1 NOTICE": [
        "Apache Cordova",
        "Copyright 2015-2020 The Apache Software Foundation",
        "This product includes software developed at",
        "The Apache Software Foundation (http://www.apache.org/).",
    ],
    "Kotlin Standard Library NOTICE": [
        "NOTICE file corresponding to the section 4 d of",
        "the Apache License, Version 2.0,",
        "Copyright 2010-2024 JetBrains s.r.o",
    ],
    "Dexie.js Apache-2.0 NOTICE": [
        "Dexie.js",
        "Copyright (c) 2014-2017 David Fahlander",
    ],
}

FORBIDDEN_PATTERNS: list[tuple[str, str]] = [
    (
        "https://github.com/apache/cordova-android/blob/10.1.1/NOTICE",
        "Cordova NOTICE must be reproduced inline rather than linked to GitHub",
    ),
]

REQUIRED_TRANSITIVE_RUST_CRATES = [
    "tao",
    "ring",
    "icu_collections",
    "webpki-roots",
]

REQUIRED_TRANSITIVE_ANDROID_LIBS = [
    "org.apache.cordova:framework",
    "org.jetbrains.kotlin:kotlin-stdlib",
    "kotlinx-coroutines",
    "com.squareup.okio:okio",
]

NON_RUNTIME_SCOPE_PREFIXES = (
    "dev",
    "build",
    "gradle plugin",
    "testimplementation",
)


def extract_section(text: str, heading_prefix: str) -> str:
    """Return the markdown slice starting at heading_prefix until the next heading of same or higher level."""
    lines = text.splitlines()
    start_idx: int | None = None
    heading_level = 0
    for idx, line in enumerate(lines):
        if line.startswith(heading_prefix):
            start_idx = idx
            heading_level = len(line) - len(line.lstrip("#"))
            break
    if start_idx is None:
        return ""

    end_idx = len(lines)
    for idx in range(start_idx + 1, len(lines)):
        stripped = lines[idx]
        if stripped.startswith("#"):
            level = len(stripped) - len(stripped.lstrip("#"))
            if level <= heading_level:
                end_idx = idx
                break
    return "\n".join(lines[start_idx:end_idx])


def parse_markdown_table(section_text: str) -> tuple[list[str], list[dict[str, str]]]:
    """Parse the first GitHub-flavored Markdown table in section_text."""
    lines = [line.strip() for line in section_text.splitlines()]
    table_lines: list[str] = []
    in_table = False
    for line in lines:
        if line.startswith("|") and line.endswith("|"):
            table_lines.append(line)
            in_table = True
        elif in_table:
            break

    if len(table_lines) < 3:
        return [], []

    headers = [cell.strip() for cell in table_lines[0].strip("|").split("|")]
    rows: list[dict[str, str]] = []
    for raw_row in table_lines[2:]:
        cells = [cell.strip() for cell in raw_row.strip("|").split("|")]
        if len(cells) != len(headers):
            continue
        rows.append(dict(zip(headers, cells, strict=True)))
    return headers, rows


def normalize_python_dep(spec: str) -> str:
    """Extract normalized package name from a PEP 508 dependency specification."""
    match = re.match(r"^\s*([A-Za-z0-9_.-]+)", spec)
    if not match:
        return spec.strip().lower()
    return match.group(1).lower().replace("_", "-")


def load_python_runtime_deps(pyproject_path: Path) -> list[str]:
    data = tomllib.loads(pyproject_path.read_text(encoding="utf-8"))
    deps = data.get("project", {}).get("dependencies", [])
    return [normalize_python_dep(dep) for dep in deps]


def load_npm_runtime_deps(package_json_path: Path) -> list[str]:
    data = json.loads(package_json_path.read_text(encoding="utf-8"))
    return sorted(data.get("dependencies", {}).keys())


def load_cargo_runtime_deps(cargo_toml_path: Path) -> list[str]:
    data = tomllib.loads(cargo_toml_path.read_text(encoding="utf-8"))
    deps = set(data.get("dependencies", {}).keys())
    for target_cfg in data.get("target", {}).values():
        if isinstance(target_cfg, dict):
            deps.update(target_cfg.get("dependencies", {}).keys())
    return sorted(deps)


def load_cargo_lock_crates(cargo_lock_path: Path) -> set[str]:
    data = tomllib.loads(cargo_lock_path.read_text(encoding="utf-8"))
    return {pkg["name"] for pkg in data.get("package", []) if "name" in pkg}


def load_android_runtime_deps(build_gradle_path: Path) -> list[str]:
    text = build_gradle_path.read_text(encoding="utf-8")
    deps: list[str] = []
    for match in re.finditer(r"^\s*implementation\s+project\(['\"]([^'\"]+)['\"]\)", text, re.MULTILINE):
        deps.append(match.group(1))
    for match in re.finditer(r"^\s*implementation\s+['\"]([^'\"]+)['\"]", text, re.MULTILINE):
        coord = match.group(1)
        parts = coord.split(":")
        if len(parts) >= 2:
            deps.append(f"{parts[0]}:{parts[1]}")
        else:
            deps.append(coord)
    return deps


def row_matches_component(component_cell: str, target: str) -> bool:
    """Check whether a table Component cell documents target (ignoring extras/backticks)."""
    cleaned = component_cell.lower().replace("`", "")
    target_lower = target.lower()
    if target_lower in cleaned:
        return True
    # Match base package name when extras like uvicorn[standard] or pyjwt[crypto] appear.
    tokens = re.split(r"[\s,/()\[\]]+", cleaned)
    return target_lower in tokens


def verify_section_rows(
    section_name: str,
    section_text: str,
    required_components: list[str],
    errors: list[str],
) -> int:
    """Verify required components, SPDX licenses, and copyright notices in a section table."""
    if not section_text:
        errors.append(f"Missing section: {section_name}")
        return 0

    headers, rows = parse_markdown_table(section_text)
    if not headers or not rows:
        errors.append(f"Could not parse dependency table in section: {section_name}")
        return 0

    if "Copyright" not in headers:
        errors.append(f"Section '{section_name}' is missing a 'Copyright' column")
    if "SPDX License" not in headers:
        errors.append(f"Section '{section_name}' is missing an 'SPDX License' column")

    for dep in required_components:
        if not any(row_matches_component(row.get("Component", ""), dep) for row in rows):
            errors.append(f"Section '{section_name}' is missing runtime dependency: {dep}")

    runtime_rows_checked = 0
    for row in rows:
        scope = row.get("Scope / Purpose", "").strip().lower()
        if any(scope.startswith(prefix) for prefix in NON_RUNTIME_SCOPE_PREFIXES):
            continue
        runtime_rows_checked += 1
        component = row.get("Component", "<unknown>")
        spdx = row.get("SPDX License", "").strip()
        copyright_text = row.get("Copyright", "").strip()
        if not spdx or spdx.lower() in {"-", "n/a", "tbd", "unknown"}:
            errors.append(f"Section '{section_name}' row {component} is missing an SPDX license identifier")
        if not copyright_text or ("©" not in copyright_text and "copyright" not in copyright_text.lower()):
            errors.append(f"Section '{section_name}' row {component} is missing a verified copyright notice")

    return runtime_rows_checked


def verify_notices(repo_root: Path, notices_path: Path) -> list[str]:
    errors: list[str] = []
    if not notices_path.is_file():
        return [f"Notices file not found: {notices_path}"]

    text = notices_path.read_text(encoding="utf-8")

    # 1. Guardrails and bilingual headings.
    for marker, description in REQUIRED_HEADINGS_AND_GUARDRAILS:
        if marker not in text:
            errors.append(f"Missing required heading/guardrail ({description}): {marker}")

    # 2. All 8 required verbatim license texts.
    for license_id, snippets in REQUIRED_LICENSE_TEXTS.items():
        missing = [s for s in snippets if s not in text]
        if missing:
            errors.append(
                f"Missing verbatim license text for {license_id} (absent clause: {missing[0]!r})"
            )

    # 3. Reproduced upstream NOTICE blocks and forbidden external substitutions.
    for notice_name, snippets in REQUIRED_NOTICE_BLOCKS.items():
        missing = [s for s in snippets if s not in text]
        if missing:
            errors.append(f"Missing reproduced {notice_name} (absent text: {missing[0]!r})")

    for forbidden, reason in FORBIDDEN_PATTERNS:
        if forbidden in text:
            errors.append(f"{reason}: found forbidden link {forbidden!r}")

    # 4. Manifest-to-notice runtime dependency coverage and copyright checks.
    backend_deps = load_python_runtime_deps(repo_root / "backend" / "pyproject.toml")
    cli_deps = load_python_runtime_deps(repo_root / "cli" / "pyproject.toml")
    frontend_deps = load_npm_runtime_deps(repo_root / "frontend" / "package.json")
    tauri_js_deps = load_npm_runtime_deps(repo_root / "frontend" / "src-tauri" / "package.json")
    cargo_deps = load_cargo_runtime_deps(repo_root / "frontend" / "src-tauri" / "Cargo.toml")
    cargo_lock_crates = load_cargo_lock_crates(repo_root / "frontend" / "src-tauri" / "Cargo.lock")
    android_deps = load_android_runtime_deps(repo_root / "frontend" / "android" / "app" / "build.gradle")

    rust_required = list(cargo_deps) + [
        crate for crate in REQUIRED_TRANSITIVE_RUST_CRATES if crate in cargo_lock_crates
    ]
    android_required = list(android_deps) + REQUIRED_TRANSITIVE_ANDROID_LIBS

    section_specs = [
        ("1. Backend", "### 1. Backend", backend_deps),
        ("2. CLI", "### 2. CLI", cli_deps),
        ("3. Web Frontend", "### 3. Web Frontend", frontend_deps),
        ("4.1 Tauri JS / CLI", "#### 4.1 Tauri JS / CLI layer", tauri_js_deps),
        ("4.2 Rust crates", "#### 4.2 Rust crates", rust_required),
        ("5. Mobile Client — Android", "### 5. Mobile Client", android_required),
    ]

    for section_label, heading_prefix, required_deps in section_specs:
        section_text = extract_section(text, heading_prefix)
        verify_section_rows(section_label, section_text, required_deps, errors)

    return errors


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify THIRD_PARTY_NOTICES.md compliance.")
    parser.add_argument(
        "--repo-root",
        type=Path,
        default=Path(__file__).resolve().parent.parent,
        help="Path to repository root (default: parent of scripts/).",
    )
    parser.add_argument(
        "--notices",
        type=Path,
        default=None,
        help="Optional path to THIRD_PARTY_NOTICES.md (default: <repo-root>/THIRD_PARTY_NOTICES.md).",
    )
    args = parser.parse_args(argv)

    repo_root = args.repo_root.resolve()
    notices_path = args.notices.resolve() if args.notices else repo_root / "THIRD_PARTY_NOTICES.md"

    errors = verify_notices(repo_root, notices_path)
    if errors:
        print(f"THIRD_PARTY_NOTICES verification FAILED ({len(errors)} issue(s)):", file=sys.stderr)
        for err in errors:
            print(f"  - {err}", file=sys.stderr)
        return 1

    print(
        "THIRD_PARTY_NOTICES verification passed: "
        f"{len(REQUIRED_LICENSE_TEXTS)}/{len(REQUIRED_LICENSE_TEXTS)} license texts, "
        f"{len(REQUIRED_NOTICE_BLOCKS)}/{len(REQUIRED_NOTICE_BLOCKS)} upstream NOTICE blocks, "
        "and all runtime dependencies with verified copyrights are present."
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
