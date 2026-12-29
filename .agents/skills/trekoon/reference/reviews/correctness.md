# Correctness

Follow a real caller through the changed code. What does the caller send, what gets saved, and what does the user see? Compare the result with what the caller expects. Try an empty input or a value right at a limit.

Trace a failure partway through. What survives a timeout or cancellation? Can a retry or a late response repeat an action or overwrite newer work? Do tests check the saved state as well as the response?

Suppose a server creates one order per request ID. In `checkout.ts`, `submitOrder()` generates a fresh ID inside the retry loop. If the server saves the order but the reply times out, the retry creates a second order. Generate the ID once per checkout, before the loop. With the same ID, the retry returns the original order. Two requests are fine if the server saves just one order.
