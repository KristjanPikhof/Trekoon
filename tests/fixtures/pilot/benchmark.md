# What does a verified renewal cost?

Run from the checkout with Bun dependencies installed and uv on PATH. The archive shares the same TOON library. Each measurement gets a disposable project. The tokenizer runs separately and ships with neither CLI.

```sh
baseline=$(mktemp -d)
git archive 07d0cc9b | tar -xf - -C "$baseline"
ln -s "$PWD/node_modules" "$baseline/node_modules"
bun tests/fixtures/pilot/benchmark.ts "$baseline/bin/trekoon" "${candidate_launcher:-bin/trekoon}"
```

Measured on macOS arm64 with Bun 1.4.5, @toon-format/toon 2.1.0, uv 0.13.9, Python 3.13.18 and tiktoken 0.14.0 using o200k_base. IDs, timestamps and temporary paths can shift token counts. Each reply is encoded twice from the same data and checked for equal decoded values. Bytes are UTF-8. Counts cover CLI replies only. Prompts, shell commands, input files, thinking and provider cache usage are outside this measurement.

The single task gets a supplied contract. The three-task example adds the API and guide. The larger one adds 17 guide pages. Both versions use the same compatible input for each size. Each run resolves the route, returns a duplicate request, restarts, corrects the fault, recovers from a stale acceptance and verifies a fresh integrated trace. Recording the wrong result or losing proof fails the run.

- Planning uses dry-run, creation and saved-plan inspection on 9.1.0. The candidate uses strict preview and summary, checks the fingerprint and keeps the preview with its quality findings.
- The lead either takes every task or grants a separate role per task. In delegated runs the lead resumes at startup and reads each submission before deciding. A peer reads both UI submissions and reviews them. The candidate uses `--summary` for routine reads and fills the template in each claim. Only the returned worker needs a new template.
- Failure includes a bad submission, negative review and return. Recovery covers the corrected submission, stale acceptance attempt, reread, fresh review and acceptance. Execution includes setup, delivery, integrated proof and confirmation.
- A reread repeats an identical read command. The two retries are the corrected submission and corrected acceptance. Full create and summary isolate field selection with the same quality checks. Neither comparison row adds to totals.

## Per-criterion verification at `da90fa07`

All three builds ran the same 20-task delegated renewal scenario. For `4a06e97b`, use the benchmark script from that commit. The lead used one verification command per decision. See the [live worker trials](delegation.md) for how the lead handled a regression.

| Build | Calls | JSON tokens | TOON tokens |
| --- | ---: | ---: | ---: |
| 9.1.0 | 120 | 38,392 | 40,324 |
| Before verification, `4a06e97b` | 119 | 32,195 | 34,455 |
| Checked submissions, `da90fa07` | 119 | 31,988 | 34,131 |

Reply tokens stayed within 1% of the previous build in both formats. The small difference can vary with generated IDs. These counts exclude the checklist input and the work of inspecting evidence.

## Compact replies at `75fc269b`

The benchmark fails if the 20-task delegated run uses as many tokens as 9.1.0 or more in either encoding. It also checks that the worker can fill the template from the first claim and that the reviewer and lead see the intended submission ID.

| Tasks | Assignment | JSON 9.1.0 | JSON compact | TOON 9.1.0 | TOON compact |
| ---: | --- | ---: | ---: | ---: | ---: |
| 1 | Lead | 5,727 | 4,688 | 6,051 | 5,083 |
| 3 | Lead | 9,099 | 6,940 | 9,488 | 7,441 |
| 20 | Lead | 31,523 | 22,693 | 32,844 | 24,198 |
| 1 | Delegated | 7,082 | 6,154 | 7,458 | 6,605 |
| 3 | Delegated | 11,060 | 9,684 | 11,594 | 10,322 |
| 20 | Delegated | 37,398 | 32,214 | 39,146 | 34,441 |

For 20 delegated tasks the complete run saved 13.9% in JSON and 12.0% in TOON. Planning saved 7,425 JSON tokens and 7,249 TOON tokens. Everything after planning cost an extra 2,241 and 2,544 tokens respectively. The two formats carried the same data. JSON needed fewer tokens overall in this example.

## Earlier self-assignment run at `b06a62ed`

The earlier run used full claims and guided recovery and closure. It counted repeated reads across roles. The current benchmark tracks repeated reads separately for each role.

TOON planning took 57% fewer tokens for three tasks and 68% fewer for twenty. Across the whole epic the savings were 3.6% and 13.3%. The single task took 9.1% more. Execution and recovery still cost more with guidance and stronger checks. Compact JSON took fewer tokens overall at every size with this tokenizer.

These are individual runs. The result depends on the work mix. Separate workers do not use self-assignment. The previous benchmark at `b90f3eb8` returned a full brief twice for each self-assignment and recorded an overall increase even on the larger examples.

| Tasks | Build | Phase | Calls | Rereads | Retries | JSON bytes | JSON tokens | TOON bytes | TOON tokens |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 9.1.0 | execution | 8 | 1 | 0 | 6746 | 2297 | 6395 | 2357 |
| 1 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 284 | 767 | 311 |
| 1 | 9.1.0 | planning | 3 | 0 | 0 | 5099 | 1347 | 5231 | 1429 |
| 1 | 9.1.0 | recovery | 6 | 1 | 2 | 5157 | 1729 | 5231 | 1866 |
| 1 | 9.1.0 | total | 20 | 2 | 2 | 17761 | 5657 | 17624 | 5963 |
| 1 | candidate | execution | 8 | 0 | 0 | 8119 | 2731 | 7878 | 2852 |
| 1 | candidate | failure | 3 | 0 | 0 | 850 | 342 | 858 | 367 |
| 1 | candidate | full create | 1 | 0 | 0 | 2300 | 646 | 2393 | 703 |
| 1 | candidate | planning | 2 | 0 | 0 | 2454 | 716 | 2567 | 794 |
| 1 | candidate | recovery | 6 | 1 | 2 | 7184 | 2310 | 7304 | 2492 |
| 1 | candidate | summary | 1 | 0 | 0 | 446 | 170 | 456 | 188 |
| 1 | candidate | total | 19 | 1 | 2 | 18607 | 6099 | 18607 | 6505 |
| 3 | 9.1.0 | execution | 16 | 1 | 0 | 12308 | 4158 | 11881 | 4377 |
| 3 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 281 | 767 | 309 |
| 3 | 9.1.0 | planning | 3 | 0 | 0 | 9341 | 2708 | 9255 | 2757 |
| 3 | 9.1.0 | recovery | 6 | 1 | 2 | 5619 | 1886 | 5657 | 2022 |
| 3 | 9.1.0 | total | 28 | 2 | 2 | 28027 | 9033 | 27560 | 9465 |
| 3 | candidate | execution | 16 | 0 | 0 | 13855 | 4606 | 13618 | 4882 |
| 3 | candidate | failure | 3 | 0 | 0 | 850 | 346 | 858 | 374 |
| 3 | candidate | full create | 1 | 0 | 0 | 3968 | 1253 | 3871 | 1272 |
| 3 | candidate | planning | 2 | 0 | 0 | 3758 | 1134 | 3755 | 1187 |
| 3 | candidate | recovery | 6 | 1 | 2 | 7972 | 2503 | 8044 | 2677 |
| 3 | candidate | summary | 1 | 0 | 0 | 448 | 172 | 458 | 189 |
| 3 | candidate | total | 27 | 1 | 2 | 26435 | 8589 | 26275 | 9120 |
| 20 | 9.1.0 | execution | 84 | 1 | 0 | 54869 | 18336 | 54104 | 19880 |
| 20 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 294 | 767 | 321 |
| 20 | 9.1.0 | planning | 3 | 0 | 0 | 34993 | 11111 | 33671 | 10805 |
| 20 | 9.1.0 | recovery | 6 | 1 | 2 | 5619 | 1920 | 5657 | 2053 |
| 20 | 9.1.0 | total | 96 | 2 | 2 | 96240 | 31661 | 94199 | 33059 |
| 20 | candidate | execution | 84 | 0 | 0 | 59504 | 20490 | 59490 | 22155 |
| 20 | candidate | failure | 3 | 0 | 0 | 850 | 337 | 858 | 361 |
| 20 | candidate | full create | 1 | 0 | 0 | 14793 | 4931 | 13304 | 4566 |
| 20 | candidate | planning | 2 | 0 | 0 | 11655 | 3640 | 10889 | 3470 |
| 20 | candidate | recovery | 6 | 1 | 2 | 7972 | 2497 | 8044 | 2667 |
| 20 | candidate | summary | 1 | 0 | 0 | 449 | 172 | 459 | 190 |
| 20 | candidate | total | 95 | 1 | 2 | 79981 | 26964 | 79281 | 28653 |
