# Historical lead review trial

Both workflows delivered the Markdown export. The difference showed up after the lead returned incomplete work. In the baseline, a worker could still mark it done and release the next task. In the pilot, the worker’s command failed and the next task stayed blocked. That premature release fails the quality bar we set before the trial.

This comparison used the tracker revisions pinned below. The baseline commands apply to those checkouts. Current Trekoon uses lead review for every new plan. See the [quickstart](quickstart.md) for the current workflow.

| Ordinary delivery | Baseline | Pilot |
|---|---:|---:|
| Export acceptance checks passed | 6 of 6 | 6 of 6 |
| Lead start to accepted epic | 4m 53s | 5m 20s |
| Total provider tokens | 3,146,431 | 4,176,526 |
| Cached input | 3,041,408 | 4,078,336 |
| Uncached input | 89,118 | 81,574 |
| Output, including reasoning | 15,905 | 16,616 |
| Human interventions / work returned | 0 / 0 | 0 / 0 |
| Tasks / feature commits | 6 / 4 | 3 / 3 |

The pilot took 27 seconds longer and used 33% more total tokens. Its uncached input was 8.5% lower. Usage sums the lead and both workers through their final reports. Elapsed time ends at the first recorded epic completion, before the external evaluation. Each workflow ran once on a shared machine. These figures do not establish a price or a general performance difference.

## What the evaluator checked

Both exports wrote and reported the requested file, identified the feature and its tasks and subtasks, named dependency relationships, displayed the external title `Has | pipe` in one table cell, preserved an existing file, and replaced it on explicit overwrite. The first evaluator rejected the pilot’s HTML entity for the pipe. The corrected check renders the Markdown and reads the displayed cell. Both unchanged feature checkouts then passed. Regression cases cover the two valid encodings, a missing row and a split cell.

For the separate recovery exercise, each lead returned `export-renderer-r1.md` because it lacked the external dependency row. Each replacement lead received the epic ID and could find the owner, artifact, missing proof and held dependent. On copies of those databases, the baseline worker’s direct completion released the dependent. The pilot rejected the same attempt with `permission_denied`. Neither the staged return nor the recovery exercise is included in the ordinary delivery figures.

## What the agents had to read

| Warm local CLI read | Baseline JSON / median time | Pilot JSON / median time |
|---|---:|---:|
| Startup (version) | 59 B / 31.7 ms | 59 B / 30.2 ms |
| Worker brief | 973 B / 60.3 ms | 1,273 B / 65.4 ms |
| Lead resume | 804 B / 107.4 ms | 2,031 B / 61.1 ms |

These are medians of six warm samples per command on the staged projects. Both baseline workers followed their briefs with a full task read. The pilot workers proceeded from their assignments without that read. Batched shell calls prevent an exact count of all repeat reads. The pilot lead had to retry the delivery target and epic closure proof commands. The shipped help and skill now show both arguments.

## Reproduce the comparison

Use Bun 1.4.5 and separate project directories, Git checkouts and tracker databases. Both feature checkouts start at `a3b530f659032de0d61d20ad773c29f726ec8859`. The baseline tracker and skill came from `e93dbf587fb065b0d0e425c3578791c605a63a9b`. The pilot tracker and skill came from `f756a9ea3701a1242b2aaf11614e4c6316a79468`. Both runs used GPT-6.2-astra with high reasoning effort, one lead and two native workers. The workers built the graph reader and renderer in parallel. The lead integrated the CLI. Workers received the product brief and did not see the evaluator or later solution.

The disposable feature commits were `21abf23047b517d9fedd673ce10128b7daed3b6c` for the baseline and `73207d6185ac204ed4642b08c5a33896ee19f796` for the pilot. To repeat the observable checks against either completed checkout, run this from the Trekoon repository.

```sh
python3 tests/fixtures/pilot/evaluate_export.py /path/to/completed-feature-checkout
```

The two baseline product-suite failures came from deletion-event tests that expected an empty payload. The implementation already supplied the parent ID for board updates. The corrected tests assert that ID. During separate skill validation, a disposable role file was printed. The lead rotated the role and verified that the old file was rejected. The skill now directs agents to inspect their assignment with `pilot resume`.

The [trial protocol](https://github.com/KristjanPikhof/Trekoon/blob/main/tests/fixtures/pilot/export-trial.md) and [executable evaluator](https://github.com/KristjanPikhof/Trekoon/blob/main/tests/fixtures/pilot/evaluate_export.py) are in the repository.
