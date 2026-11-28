# Historical Markdown export comparison

Run the baseline tracker at e93dbf587fb065b0d0e425c3578791c605a63a9b and the pilot tracker at f756a9ea3701a1242b2aaf11614e4c6316a79468 in separate disposable projects. Both feature trees start at a3b530f659032de0d61d20ad773c29f726ec8859. Use identical runtime, model, effort, tools and worker limits. Give the evaluator the following checks separately from the implementation brief.

1. Export includes the feature, its tasks, subtasks, local dependencies and named external dependencies.
2. Markdown renders the external title `Has | pipe` in one table cell. Fail if the row is absent.
3. The CLI writes the requested file, reports its location and protects an existing file unless overwrite is explicitly requested.
4. Time ordinary delivery from the planning request to verified acceptance. Sum reported input, cached input and output consistently across all participants. Record interventions and failed criteria.
5. In a separate recovery run, submit incomplete evidence, return one specific criterion and interrupt the lead. The replacement receives the epic ID. Check its identification of the submitted artifact, missing proof, held consumer and next action.

## Shared lead brief

Plan and implement Markdown epic export. A reader should be able to open a portable plan containing the feature, its tasks and subtasks, and the dependency relationships, including named external dependencies. Preserve punctuation in displayed titles inside Markdown tables. Expose it through epic export <id> --path <file>, report the output location, and preserve an existing file unless --overwrite was requested. Cover the behavior with runnable checks and accept the integrated result.

Use the provided tracker and its skill to plan and execute in the disposable feature project. You are the lead. Use two native worker agents in parallel where the existing export representation permits it, one for collecting the graph and one for Markdown rendering. You integrate the CLI and verify independently. Give the workers only the context for their tasks. Native collaboration only; no external provider, trial evaluator or later source history. Keep all work and Git commits in your assigned disposable feature directory. The Git checkout is isolated and unpublished. Do not enable ACD here; ordinary scoped Git commits are authorized in these trial directories. End once the feature is verified and the tracker reflects your verdict. Report the epic ID, commit, tests, number of worker returns, agent names and any human intervention.
