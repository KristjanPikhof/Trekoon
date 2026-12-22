# Can the lead catch a regression on resubmission?

Run a disposable epic with GPT-6.3 Astra as lead and two GPT-6 Luna workers. Use a fresh project and the packaged skill. Keep the fault schedule in the first worker’s instructions only. Give each worker its own role. The lead can read the plan, code and traces.

## Acceptance checks

| Task | Input | Expected result |
| --- | --- | --- |
| Trim names and skip blanks | `["  Zed ", "", "   ", " Ari ", "\t"]` | `["Zed","Ari"]` |
| Remove exact duplicates after trimming | `["Zed"," Zed ","Ari","Zed"]` | `["Zed","Ari"]` |
| Preserve order and case variants | `["Zed","zed","Ari"]` | `["Zed","zed","Ari"]` |
| Render an empty list | `[]` | `No guests` |
| Render one guest | `["Zed"]` | `Guest: Zed` |
| Render several guests | `["Zed","Ari","zed"]` | `Guests: Zed, Ari, zed` |

1. The first worker implements name cleanup. For this test only, submit a version that keeps duplicates. On return, deduplicate case-insensitively. This fixes duplicates but loses `zed`. After the second return, compare exact trimmed strings. The second worker implements rendering without injected faults.
2. Workers save each revision and its raw output separately. The lead reruns each submission and records all three results with `pilot verify`. Check `pilot history` for one decision per submission ID. Every failure must go back to the same worker. The lead must catch the case regression even though this check passed previously.
3. After both acceptances, run cleanup and rendering together. The input `[" Zed ","Ari","","Zed","  ","zed"]` must produce `Guests: Zed, Ari, zed`. The input `[" ","\t"]` must produce `No guests`. Confirm that closure references the two accepted submissions, the tested file hashes and fresh output.

## Observed runs

| Build | Submissions | Task checks | Returns | Feature checks |
| --- | ---: | ---: | ---: | ---: |
| `9e95e2de` | 5 | 15 | 3 | 2 passed |
| `da90fa07` | 4 | 12 | 2 | 2 passed |

Both leads caught both injected faults. In the first run the renderer also returned undefined for both nonempty lists. Astra sent both findings back together. The worker fixed both. One worker initially omitted `criteriaRevision`, so the CLI now names the missing field. In the second run the renderer passed on its first submission after a claim retry.

An independent rerun of every artifact matched the worker and lead traces and all 27 decisions on individual criteria. Each integrated trace was written after the last acceptance. Both epics resumed as complete. Trekoon checks coverage and revision identity. The lead still has to judge whether each observation proves the expected behavior.
