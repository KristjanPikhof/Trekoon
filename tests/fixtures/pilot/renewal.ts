import original from "./session-renewal.json";

export function renewalChecks(task: string, submissionId: string) {
  const checks = task === "api" ? { contract: { pass: "Renewal 200, denial 401" } }
    : task === "ui" ? { resume: { pass: "One saved request" }, denial: { pass: "Sign-in keeps the action" } }
    : { guide: { pass: "Explains both renewal and denial" } };
  return { submissionId, checks };
}

export function renewalPlan() {
  const plan = structuredClone(original);
  plan.pilot.outcome = "Resume once after renewal. On denial keep the saved action and open the agreed sign-in route.";
  const ui = plan.pilot.tasks.ui;
  Object.assign(ui, { independentReview: true });
  ui.criteria = [
    { id: "resume", outcome: "Two callbacks send the saved action once and clear it on success (saved is null).",
      proof: "Trace the action ID, request count and final saved value." },
    { id: "denial", outcome: "Denial sends zero requests and preserves the action.", proof: "Trace the route, saved action and request count." },
  ];
  for (const criterion of [...ui.criteria, ...plan.pilot.criteria]) Object.assign(criterion, { proofKind: "file" });
  plan.pilot.tasks.docs.criteria[0]!.outcome = "Readers can explain success and denial.";
  return plan;
}

export function runRenewal(contract: { renewed: number; denied: number }, route: string, deduplicate = true) {
  function attempt(status: number) {
    const requests: string[] = [];
    let saved: string | null = "read-17";
    const callback = () => {
      if (status !== 200 || !saved) return;
      requests.push(saved);
      if (deduplicate) saved = null;
    };
    callback();
    callback();
    return { requests, saved, route: status === 401 ? route : null };
  }
  return { resume: attempt(contract.renewed), denial: attempt(contract.denied) };
}

// Check observed effects independently of the tracker or the implementation's status.
export function validTrace(trace: ReturnType<typeof runRenewal>): boolean {
  return trace.resume.requests.length === 1 && trace.resume.requests[0] === "read-17" &&
    trace.resume.saved === null && trace.resume.route === null && trace.denial.requests.length === 0 &&
    trace.denial.saved === "read-17" && trace.denial.route === "/sign-in";
}
