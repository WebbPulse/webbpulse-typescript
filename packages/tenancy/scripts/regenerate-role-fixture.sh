#!/usr/bin/env bash
set -euo pipefail

usage() {
  echo "Usage: $0 <webbpulse-python checkout> <tag>" >&2
  echo "Regenerates test/fixtures/webbpulse-tenancy-core.json (roles, suspended-org permissions and the can_in_org truth table) from webbpulse.tenancy.core at <tag>." >&2
  exit 2
}

[ "$#" -eq 2 ] || usage

python_repo=$1
tag=$2
module_path=src/webbpulse/tenancy/core.py
package_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
fixture="$package_dir/test/fixtures/webbpulse-tenancy-core.json"

if ! git -C "$python_repo" rev-parse --verify --quiet "refs/tags/$tag" >/dev/null; then
  echo "Tag $tag not found in $python_repo. Run: git -C $python_repo fetch --tags" >&2
  exit 1
fi

workdir=$(mktemp -d)
trap 'rm -rf "$workdir"' EXIT

git -C "$python_repo" show "$tag:$module_path" >"$workdir/core.py"

cat >"$workdir/dump.py" <<'PY'
import importlib.util
import json
import sys

core_path, tag, out_path = sys.argv[1], sys.argv[2], sys.argv[3]
spec = importlib.util.spec_from_file_location("webbpulse_tenancy_core", core_path)
if spec is None or spec.loader is None:
    raise SystemExit(f"cannot load {core_path}")
core = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = core
spec.loader.exec_module(core)

permissions = list(core.ORG_PERMISSIONS)
fixture = {
    "source": {
        "package": "webbpulse",
        "tag": tag,
        "module": "webbpulse.tenancy.core",
    },
    "org_roles": list(core.ORG_ROLES),
    "org_permissions": permissions,
    "org_statuses": list(core.ORG_STATUSES),
    "role_permissions": {
        role: [p for p in permissions if p in core.ROLE_PERMISSIONS[role]]
        for role in core.ORG_ROLES
    },
    "suspended_org_permissions": [
        p for p in permissions if p in core.SUSPENDED_ORG_PERMISSIONS
    ],
    "can_in_org": {
        role: {
            status: [p for p in permissions if core.can_in_org(role, status, p)]
            for status in core.ORG_STATUSES
        }
        for role in core.ORG_ROLES
    },
}
with open(out_path, "w", encoding="utf-8") as handle:
    json.dump(fixture, handle, indent=2)
    handle.write("\n")
PY

mkdir -p "$(dirname "$fixture")"
uv run --quiet --no-project --with 'pydantic>=2,<3' python -I "$workdir/dump.py" "$workdir/core.py" "$tag" "$fixture"
npx --no-install prettier --write "$fixture" >/dev/null
echo "Wrote $fixture from webbpulse $tag"
