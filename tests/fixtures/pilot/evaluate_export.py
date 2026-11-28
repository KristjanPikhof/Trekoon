"""Run the historical export trial against a pinned feature checkout (docs/pilot-trial.md)."""

from html.parser import HTMLParser
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile


class TableCells(HTMLParser):
    """Collect the displayed text of body cells, including text inside links."""

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.cells = []
        self.current = None

    def handle_starttag(self, tag, attrs):
        if tag == "td":
            self.current = []

    def handle_data(self, data):
        if self.current is not None:
            self.current.append(data)

    def handle_endtag(self, tag):
        if tag == "td" and self.current is not None:
            self.cells.append("".join(self.current))
            self.current = None


def has_external_title(markdown: str) -> bool:
    rendered = subprocess.run(
        ["bun", "-e", "process.stdout.write(Bun.markdown.html(await Bun.stdin.text()))"],
        input=markdown, capture_output=True, text=True, timeout=10, check=True,
    )
    cells = TableCells()
    cells.feed(rendered.stdout)
    return any("Has | pipe" in cell for cell in cells.cells)


def evaluate(feature: Path) -> dict[str, bool]:
    launcher = feature.resolve() / "bin" / "trekoon"
    env = {key: value for key, value in os.environ.items() if key != "TREKOON_ROLE_FILE"}

    with tempfile.TemporaryDirectory(prefix="trekoon-export-evaluator-") as directory:
        root = Path(directory)

        def cli(*args: str) -> subprocess.CompletedProcess:
            return subprocess.run(
                [launcher, "--json", *args], cwd=root, capture_output=True,
                text=True, env=env, timeout=30,
            )

        def create(kind: str, title: str, *parents: str) -> str:
            response = cli(kind, "create", *parents, "--title", title, "--description", "Comparison fixture")
            response.check_returncode()
            return json.loads(response.stdout)["data"][kind]["id"]

        epic = create("epic", "Comparison feature")
        other = create("epic", "External feature")
        first = create("task", "Publish comparison contract", "--epic", epic)
        consumer = create("task", "Consume comparison contract", "--epic", epic)
        create("subtask", "Exercise both outcomes", "--task", consumer)
        external = create("task", "Has | pipe", "--epic", other)
        cli("dep", "add", consumer, first).check_returncode()
        cli("dep", "add", first, external).check_returncode()

        output = root / "feature.md"
        args = ("epic", "export", epic, "--path", str(output))
        written = cli(*args)
        markdown = output.read_text() if output.exists() else ""
        lines = markdown.splitlines()
        titles = ("Comparison feature", "Publish comparison contract", "Consume comparison contract", "Exercise both outcomes")
        checks = {
            "writes_requested_file": written.returncode == 0 and bool(markdown) and str(output) in written.stdout,
            "readable_feature_tasks_subtasks": all(title in markdown for title in titles)
                and bool(re.search(r"^#\s+.+", markdown, re.M)),
            "names_dependency_relationships": bool(re.search(r"dependenc|depends on|blocked by|requires", markdown, re.I))
                and any((first in line or titles[1] in line) and (consumer in line or titles[2] in line) for line in lines),
            "external_title_in_single_table_cell": has_external_title(markdown),
        }
        output.write_text("existing contents")
        denied = cli(*args)
        checks["preserves_existing_file"] = denied.returncode != 0 and output.read_text() == "existing contents"
        replaced = cli(*args, "--overwrite")
        checks["explicit_overwrite"] = replaced.returncode == 0 and titles[0] in output.read_text()
        return checks


if __name__ == "__main__":
    results = evaluate(Path(sys.argv[1]))
    print(json.dumps(results, indent=2))
    sys.exit(0 if all(results.values()) else 1)
