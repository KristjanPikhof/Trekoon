# Renewal checks on 9.1.0

At `07d0cc9b`, import the one-task example in the planning reference into a fresh temporary directory for each case. Run `trekoon --json` with the indicated role. Use the saved epic ID for `$e` and the current submission ID for `$s`. Submit a real trace for `resume`. Remove the directory and roles after each run.

| Case and command | Observed | Required |
| --- | --- | --- |
| Require independent review. Reviewer runs `pilot review "$e" --ref "$s" --text "REQUEST_CHANGES. Observed two requests instead of one."`. Lead runs `pilot accept "$e" --task ui --ref "$s" --text Checked`. | Accepted | Require an explicit decision. Block rejected work. |
| Accept a valid single request. Put `{"journey":"./missing.log"}` in proof.json. Lead runs `pilot close "$e" --file proof.json`. | Complete | Identify missing journey proof and keep open. |
| Add one question with empty task list. Lead runs `pilot resume "$e"`. | Resume assigned work | Show the decision needed. |
| Assigned worker runs `pilot claim "$e"`. | Empty decisions | Include the saved decision to preserve the action. |
| Run `epic export "$e"`. | No request count check | Show the task criterion and proof. |
| Set the criterion to “It works.” and “Checked.”. Run `epic create --from-file plan.json --dry-run`. | Ready | Explain what to observe and record. |
| Run `epic create --from-file plan.json --quality strict --dry-run` on the original example. | Failed quality validation | Accept the structured criteria. |

The launcher test also checks restart, return, stale submission, replacement and concurrent verdicts in separate processes.
