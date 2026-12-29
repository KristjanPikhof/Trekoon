# Reliability and performance

Trace each async operation through completion, failure and cancellation. Who awaits it, reports errors and releases resources? Check shared state for stale reads and partial writes. Do transactions cover related updates? Can a timeout trigger duplicate work? Check retry limits, backoff and idempotency.

Count calls inside loops. Look for a query per row, blocking I/O, repeated parsing and CPU work on frequent paths. What bounds queues, buffers and caches? What frees retained data?

Suppose search A starts before B. B displays its results first, then A's stale callback overwrites them. Check the request ID before updating the view. If the view parses the whole response once per result, displaying 50 results takes 50 parses. Report the call count. Describe any slowdown, memory growth or race as a risk unless measurements or a trace confirm it.
