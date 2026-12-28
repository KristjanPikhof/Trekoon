import { spawn } from "bun";

const terminal = { stdin: "inherit", stdout: "inherit", stderr: "inherit" } as const;

console.error("Running the type check and tests while you sign in to npm.");
const login = spawn(["npm", "login", "--auth-type=web"], terminal);
const checks = spawn(["npm", "run", "prepublishOnly"], {
  detached: true, stdin: "ignore", stdout: "pipe", stderr: "pipe",
});
// Drain both streams without scrolling the login prompt off screen.
const output = Promise.all([new Response(checks.stdout).text(), new Response(checks.stderr).text()]);

function stop(): void {
  if (login.exitCode === null && !login.signalCode) login.kill();
  // Stop the whole background group, including the test runner started by npm.
  if (checks.exitCode === null && !checks.signalCode) {
    try {
      process.kill(-checks.pid, "SIGTERM");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
    }
  }
}

function cancel(): never {
  stop();
  process.exit(1);
}
const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
for (const signal of signals) process.on(signal, cancel);

await Promise.all([
  login.exited.then(code => {
    if (code !== 0) stop();
    else if (checks.exitCode === null) console.error("Signed in. Waiting for the checks to finish.");
  }),
  checks.exited.then(async code => {
    if (code === 0) return;
    stop();
    if (!checks.signalCode) console.error((await output).join(""));
  }),
]);
if (login.exitCode !== 0 || checks.exitCode !== 0) process.exit(1);
for (const signal of signals) process.off(signal, cancel);

// Start a fresh npm process for the saved credentials. The only publish hook ran above.
console.error("Checks passed. npm may ask you to approve publication in the browser.");
const publish = spawn(["npm", "publish", "--ignore-scripts", ...process.argv.slice(2)], terminal);
process.exit(await publish.exited);
