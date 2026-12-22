# What does a verified renewal cost?

Run from the checkout with Bun dependencies installed and uv on PATH. The archive shares the same TOON library. Each measurement gets a disposable project. The tokenizer runs separately and ships with neither CLI.

```sh
baseline=$(mktemp -d)
git archive 07d0cc9b | tar -xf - -C "$baseline"
ln -s "$PWD/node_modules" "$baseline/node_modules"
bun tests/fixtures/pilot/benchmark.ts "$baseline/bin/trekoon"
```

Measured on macOS arm64 with Bun 1.4.5, @toon-format/toon 2.1.0, uv 0.13.9, Python 3.13.18 and tiktoken 0.14.0 using o200k_base. Candidate CLI at `b90f3eb8`. IDs, timestamps and temporary paths can shift token counts. Each reply is encoded twice from the same data and checked for equal decoded values. Bytes are UTF-8. Counts cover CLI replies only. Prompts, shell commands, input files, thinking and provider cache usage are outside this measurement.

The single task gets a supplied contract. The three-task example adds the API and guide. The larger one adds 17 guide pages. Both versions use the same compatible input for each size. Each run resolves the route, returns a duplicate request, restarts, corrects the fault, recovers from a stale acceptance and verifies a fresh integrated trace. Recording the wrong result or losing proof fails the run.

- Planning uses dry-run, creation and saved-plan inspection on 9.1.0. The candidate uses strict preview and summary, checks the fingerprint and keeps the preview with its quality findings.
- Execution includes lead setup, delivery, integrated proof and confirmation. Failure includes the bad submission, negative review and return. Recovery includes guided help on the candidate, the corrected submission, stale error, reread, fresh review and acceptance.
- A reread repeats an identical read command. The two retries are the corrected submission and corrected acceptance. Full create and summary isolate field selection with the same quality checks. Neither comparison row adds to totals.

## Results

The two-call plan cut TOON planning tokens by 56% on three tasks and 68% on twenty. Execution and recovery cost more with guidance and extra checks. The complete candidate run used 10% and 11% more TOON tokens respectively. Compact JSON took fewer tokens overall at every size with this tokenizer. Choose the shorter reply first. A format switch alone does not guarantee a saving.

| Tasks | Build | Phase | Calls | Rereads | Retries | JSON bytes | JSON tokens | TOON bytes | TOON tokens |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 9.1.0 | execution | 8 | 1 | 0 | 6746 | 2274 | 6395 | 2334 |
| 1 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 275 | 767 | 299 |
| 1 | 9.1.0 | planning | 3 | 0 | 0 | 5099 | 1353 | 5231 | 1436 |
| 1 | 9.1.0 | recovery | 6 | 1 | 2 | 5157 | 1718 | 5231 | 1853 |
| 1 | 9.1.0 | total | 20 | 2 | 2 | 17761 | 5620 | 17624 | 5922 |
| 1 | candidate | execution | 8 | 0 | 0 | 9390 | 3042 | 9128 | 3174 |
| 1 | candidate | failure | 3 | 0 | 0 | 850 | 323 | 858 | 348 |
| 1 | candidate | full create | 1 | 0 | 0 | 2300 | 664 | 2393 | 721 |
| 1 | candidate | planning | 2 | 0 | 0 | 2454 | 709 | 2567 | 785 |
| 1 | candidate | recovery | 6 | 1 | 2 | 7184 | 2261 | 7304 | 2436 |
| 1 | candidate | summary | 1 | 0 | 0 | 446 | 171 | 456 | 188 |
| 1 | candidate | total | 19 | 1 | 2 | 19878 | 6335 | 19857 | 6743 |
| 3 | 9.1.0 | execution | 16 | 1 | 0 | 12308 | 4100 | 11881 | 4324 |
| 3 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 287 | 767 | 315 |
| 3 | 9.1.0 | planning | 3 | 0 | 0 | 9341 | 2688 | 9255 | 2732 |
| 3 | 9.1.0 | recovery | 6 | 1 | 2 | 5619 | 1876 | 5657 | 2015 |
| 3 | 9.1.0 | total | 28 | 2 | 2 | 28027 | 8951 | 27560 | 9386 |
| 3 | candidate | execution | 16 | 0 | 0 | 17412 | 5714 | 17144 | 6044 |
| 3 | candidate | failure | 3 | 0 | 0 | 850 | 349 | 858 | 376 |
| 3 | candidate | full create | 1 | 0 | 0 | 3968 | 1224 | 3871 | 1244 |
| 3 | candidate | planning | 2 | 0 | 0 | 3758 | 1150 | 3755 | 1200 |
| 3 | candidate | recovery | 6 | 1 | 2 | 7972 | 2502 | 8044 | 2662 |
| 3 | candidate | summary | 1 | 0 | 0 | 448 | 173 | 458 | 189 |
| 3 | candidate | total | 27 | 1 | 2 | 29992 | 9715 | 29801 | 10282 |
| 20 | 9.1.0 | execution | 84 | 1 | 0 | 54869 | 17881 | 54104 | 19392 |
| 20 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 288 | 767 | 312 |
| 20 | 9.1.0 | planning | 3 | 0 | 0 | 34993 | 11006 | 33671 | 10693 |
| 20 | 9.1.0 | recovery | 6 | 1 | 2 | 5619 | 1845 | 5657 | 1976 |
| 20 | 9.1.0 | total | 96 | 2 | 2 | 96240 | 31020 | 94199 | 32373 |
| 20 | candidate | execution | 84 | 0 | 0 | 79681 | 27312 | 79738 | 29475 |
| 20 | candidate | failure | 3 | 0 | 0 | 850 | 350 | 858 | 377 |
| 20 | candidate | full create | 1 | 0 | 0 | 14793 | 4911 | 13304 | 4566 |
| 20 | candidate | planning | 2 | 0 | 0 | 11655 | 3623 | 10889 | 3456 |
| 20 | candidate | recovery | 6 | 1 | 2 | 7972 | 2518 | 8044 | 2682 |
| 20 | candidate | summary | 1 | 0 | 0 | 449 | 181 | 459 | 198 |
| 20 | candidate | total | 95 | 1 | 2 | 100158 | 33803 | 99529 | 35990 |
