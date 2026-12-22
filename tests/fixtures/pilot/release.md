# Trekoon 10.0.0-rc.1 release check

**Hold publication for the scored human reading (S18c).** The reader approved the export. The six comprehension answers are still unscored. The release lead should give a reader the exported Markdown alone, compare their answers with the [scoring sheet](renewal-scoring.md) and repeat any missed item after clarification. No package was published.

Tested `b06a62ed67a547090a29aa9132f81e67c67e4978` with its bundled skill on macOS arm64, Bun 1.4.5. The local tarball SHA-256 was `5cb5ae4ef2710a15af33d2e353a2d84648b38f61c42e77eb058f817ec06a71c7`.

| Check | Evidence |
| --- | --- |
| Upgrade | Pre-pilot export stayed readable. A 9.1.0 draft requested a criterion, returned work retained its correction and pending text-only review needed a decision. A closed record kept its historical proof. After reopening, missing proof blocked closure. |
| Older writer | Before migration 16, 9.1.0 accepted an explicitly rejected revision. After migration, the old write failed and the new lead still saw the return action. A restored pre-upgrade backup recovered the exact pending submission. |
| Source and package | Type checking and build passed. All 997 repository tests and 15 installed-launcher tests passed. The bundled skill matched the source, its quickstart closed a disposable epic and all three scripted cases passed. |
| Independent review | Six installed scenarios and four additional checks passed across JSON and TOON. Missing proof recorded zero close events. The corrected submission required fresh approval. Repeated closure recorded one event. The final IDs matched the accepted tasks. |
| Cost and usability | See [reply counts](benchmark.md) and [blind trial results](renewal-scoring.md). The earlier single-task run cost more. The compact workflow now saves tokens at all three tested sizes. A syntactically valid reference can still describe a wrong result. The lead must inspect the evidence. |

The interrupted renewal passed at `integrated-v2`. Two callbacks sent `read-17` once and cleared the saved action. Denial sent nothing, preserved the action and opened `/sign-in`. The independent reviewer matched the integrated trace to the corrected UI artifact.

## Repeat the checks

Use the [baseline archive setup](benchmark.md) to set `baseline`. Run from the repository root.

```sh
set -eu
bunx tsc --noEmit
bun test ./tests
bun run build
dest=$(mktemp -d)
bun pm pack --destination "$dest"
mkdir "$dest/app"
(cd "$dest/app" && echo '{"private":true}' > package.json && bun add "$dest"/*.tgz)
candidate_launcher="$dest/app/node_modules/.bin/trekoon"
export TREKOON_TEST_LAUNCHER="${candidate_launcher:?Set candidate_launcher first}"
diff -qr -x .DS_Store .agents/skills/trekoon "$dest/app/node_modules/trekoon/.agents/skills/trekoon"
bun test tests/integration/pilot-installed.test.ts
bun tests/fixtures/pilot/upgrade.ts "$baseline/bin/trekoon"
bun tests/fixtures/pilot/trial.ts script
```

[Upgrade and recovery](../../../docs/commands.md#upgrading-from-910) require the matching CLI and skill. Keep the pre-upgrade backup, role files and proof artifacts outside Git. The branch and package checks found no tracker databases, private roles or machine-specific trial outputs.
