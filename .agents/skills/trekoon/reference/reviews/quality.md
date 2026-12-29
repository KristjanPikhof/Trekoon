# Tests and documentation

For each changed rule, find the assertion that would catch a regression. Follow realistic input through the public entry point. Could a mock bypass the changed code? Check boundary cases and what users see or lose when a request fails.

Which test would fail if the old behaviour returned? Similar tests can protect different callers. Before suggesting a test or assertion is redundant, check whether removing it would let a fault slip through.

Check the README, help text, agent instructions and migration examples against the actual defaults and output.

Suppose the upload limit drops from 10 MiB to 5 MiB. Two tests make identical success checks on the same 5 MiB upload. One success assertion protects the inclusive limit. Both tests still pass under the old rule. Check that one byte more returns `413` and leaves no stored file. Flag the help example that still promises a 10 MiB upload.
