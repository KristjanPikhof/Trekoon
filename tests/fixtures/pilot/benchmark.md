# What does a verified renewal cost?

Run from the checkout with Bun dependencies installed and uv on PATH. The archive shares the same TOON library. Each measurement gets a disposable project. The tokenizer runs separately and ships with neither CLI.

```sh
baseline=$(mktemp -d)
git archive 07d0cc9b | tar -xf - -C "$baseline"
ln -s "$PWD/node_modules" "$baseline/node_modules"
bun tests/fixtures/pilot/benchmark.ts "$baseline/bin/trekoon"
```

Measured on macOS arm64 with Bun 1.4.5, @toon-format/toon 2.1.0, uv 0.13.9, Python 3.13.18 and tiktoken 0.14.0 using o200k_base. Candidate CLI at `0b131069`. IDs, timestamps and temporary paths can shift token counts. Each reply is encoded twice from the same data and checked for equal decoded values. Bytes are UTF-8. Counts cover CLI replies only. Prompts, shell commands, input files, thinking and provider cache usage are outside this measurement.

The single task gets a supplied contract. The three-task example adds the API and guide. The larger one adds 17 guide pages. Both versions use the same compatible input for each size. Each run resolves the route, returns a duplicate request, restarts, corrects the fault, recovers from a stale acceptance and verifies a fresh integrated trace. Recording the wrong result or losing proof fails the run.

- Planning uses dry-run, creation and saved-plan inspection on 9.1.0. The candidate uses strict preview and summary, checks the fingerprint and keeps the preview with its quality findings.
- Execution includes lead setup, delivery, integrated proof and confirmation. Failure includes the bad submission, negative review and return. Recovery includes guided help on the candidate, the corrected submission, stale error, reread, fresh review and acceptance.
- A reread repeats an identical read command. The two retries are the corrected submission and corrected acceptance. Full create and summary isolate field selection with the same quality checks. Neither comparison row adds to totals.

## Results

The two-call plan cut TOON planning tokens by 57% on three tasks and 68% on twenty. Execution and recovery cost more with guidance and extra checks. The complete candidate run used 7% and 3% more TOON tokens respectively. Compact JSON took fewer tokens overall at every size with this tokenizer. Choose the shorter reply first. A format switch alone does not guarantee a saving.

| Tasks | Build | Phase | Calls | Rereads | Retries | JSON bytes | JSON tokens | TOON bytes | TOON tokens |
| ---: | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 1 | 9.1.0 | execution | 8 | 1 | 0 | 6650 | 2203 | 6295 | 2279 |
| 1 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 283 | 767 | 310 |
| 1 | 9.1.0 | planning | 3 | 0 | 0 | 4955 | 1304 | 5081 | 1392 |
| 1 | 9.1.0 | recovery | 6 | 1 | 2 | 5061 | 1672 | 5131 | 1814 |
| 1 | 9.1.0 | total | 20 | 2 | 2 | 17425 | 5462 | 17274 | 5795 |
| 1 | candidate | execution | 8 | 0 | 0 | 9205 | 3029 | 8939 | 3160 |
| 1 | candidate | failure | 3 | 0 | 0 | 759 | 288 | 767 | 315 |
| 1 | candidate | full create | 1 | 0 | 0 | 2252 | 647 | 2343 | 707 |
| 1 | candidate | planning | 2 | 0 | 0 | 2406 | 717 | 2517 | 792 |
| 1 | candidate | recovery | 6 | 1 | 2 | 6892 | 2182 | 7006 | 2362 |
| 1 | candidate | summary | 1 | 0 | 0 | 446 | 179 | 456 | 196 |
| 1 | candidate | total | 19 | 1 | 2 | 19262 | 6216 | 19229 | 6629 |
| 3 | 9.1.0 | execution | 16 | 1 | 0 | 12212 | 4116 | 11781 | 4320 |
| 3 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 270 | 767 | 294 |
| 3 | 9.1.0 | planning | 3 | 0 | 0 | 9197 | 2680 | 9105 | 2711 |
| 3 | 9.1.0 | recovery | 6 | 1 | 2 | 5523 | 1816 | 5557 | 1947 |
| 3 | 9.1.0 | total | 28 | 2 | 2 | 27691 | 8882 | 27210 | 9272 |
| 3 | candidate | execution | 16 | 0 | 0 | 16931 | 5527 | 16659 | 5880 |
| 3 | candidate | failure | 3 | 0 | 0 | 759 | 277 | 767 | 305 |
| 3 | candidate | full create | 1 | 0 | 0 | 3920 | 1205 | 3821 | 1222 |
| 3 | candidate | planning | 2 | 0 | 0 | 3710 | 1106 | 3705 | 1160 |
| 3 | candidate | recovery | 6 | 1 | 2 | 7680 | 2407 | 7746 | 2583 |
| 3 | candidate | summary | 1 | 0 | 0 | 448 | 169 | 458 | 187 |
| 3 | candidate | total | 27 | 1 | 2 | 29080 | 9317 | 28877 | 9928 |
| 20 | 9.1.0 | execution | 84 | 1 | 0 | 54773 | 18374 | 54004 | 19913 |
| 20 | 9.1.0 | failure | 3 | 0 | 0 | 759 | 278 | 767 | 304 |
| 20 | 9.1.0 | planning | 3 | 0 | 0 | 34849 | 11037 | 33521 | 10722 |
| 20 | 9.1.0 | recovery | 6 | 1 | 2 | 5523 | 1822 | 5557 | 1951 |
| 20 | 9.1.0 | total | 96 | 2 | 2 | 95904 | 31511 | 93849 | 32890 |
| 20 | candidate | execution | 84 | 0 | 0 | 76684 | 25333 | 76737 | 27505 |
| 20 | candidate | failure | 3 | 0 | 0 | 759 | 282 | 767 | 309 |
| 20 | candidate | full create | 1 | 0 | 0 | 14745 | 4960 | 13254 | 4601 |
| 20 | candidate | planning | 2 | 0 | 0 | 11607 | 3578 | 10839 | 3420 |
| 20 | candidate | recovery | 6 | 1 | 2 | 7680 | 2376 | 7746 | 2540 |
| 20 | candidate | summary | 1 | 0 | 0 | 449 | 168 | 459 | 185 |
| 20 | candidate | total | 95 | 1 | 2 | 96730 | 31569 | 96089 | 33774 |
