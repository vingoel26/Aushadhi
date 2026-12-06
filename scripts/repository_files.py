# Owner: Shared — Anjali (P1 / repository documentation)
"""Emit complete authored files, excluding dependency-generated artifacts."""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
excluded = {
    ".git", "node_modules", ".next", ".venv", "__pycache__", ".pytest_cache",
    ".ruff_cache", ".temp", "test-results", "playwright-report",
    ".hypothesis", ".agents", "data", "data_out",
}
out = ROOT / "docs/repository-files.md"
# Generated data artifacts (git-ignored) are reproducible outputs, not source.
generated = {"db/seed/catalog_prepared.csv", "db/seed/rx_worklist.csv"}
files = sorted(
    p for p in ROOT.rglob("*")
    if p.is_file() and not any(part in excluded for part in p.relative_to(ROOT).parts)
    and not any(part.endswith(".egg-info") for part in p.parts)
    and p != out and p.name not in {".env", ".env.local", "skills-lock.json"}
    and not p.name.endswith((".pyc", ".tsbuildinfo"))
    and "supabase/migrations" not in str(p)
    and p.relative_to(ROOT).as_posix() not in generated
)


def tree(paths):
    root = {}
    for path in paths:
        node = root
        for part in path.relative_to(ROOT).parts:
            node = node.setdefault(part, {})

    def render(node, prefix=""):
        lines = []
        for index, (name, children) in enumerate(sorted(node.items())):
            last = index == len(node)-1
            lines.append(prefix + ("└── " if last else "├── ") + name + ("/" if children else ""))
            lines.extend(render(children, prefix + ("    " if last else "│   ")))
        return lines

    return "\n".join(["sasta-dawa/"] + render(root))


with out.open("w") as handle:
    handle.write("<!-- Owner: Shared — Anjali (P1 / repository documentation) -->\n")
    handle.write("# Complete starter repository\n\n## File tree\n\n```text\n")
    handle.write(tree(files))
    handle.write("\n```\n")
    for path in files:
        handle.write(f"\n## `{path.relative_to(ROOT)}`\n\n````{path.suffix[1:]}\n")
        handle.write(path.read_text())
        handle.write("\n````\n")
print(out)
