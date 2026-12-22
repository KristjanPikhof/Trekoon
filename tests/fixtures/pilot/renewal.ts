import original from "./session-renewal.json";

export function renewalPlan() {
  const plan = structuredClone(original);
  plan.pilot.outcome = "Resume once after renewal. On denial keep the saved action and open the agreed sign-in route.";
  const ui = plan.pilot.tasks.ui;
  Object.assign(ui, { independentReview: true });
  ui.criteria = [
    { id: "resume", outcome: "Two callbacks for one saved action send one request.", proof: "Trace the action ID and request count." },
    { id: "denial", outcome: "Denial sends zero requests and preserves the action.", proof: "Trace the route, saved action and request count." },
  ];
  for (const criterion of [...ui.criteria, ...plan.pilot.criteria]) Object.assign(criterion, { proofKind: "file" });
  plan.pilot.tasks.docs.criteria[0]!.outcome = "Readers can explain success and denial.";
  return plan;
}
