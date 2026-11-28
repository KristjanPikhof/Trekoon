import type { Database } from "bun:sqlite";
import type { MutationService } from "../domain/mutation-service";
import { verifyDelivery } from "./delivery";
import type { PilotArgs } from "./actions";
import { note } from "./record";
import type { PilotRole } from "./role";
import { requireAssignee, requireLead } from "./state";
import { checkCommits, checkCoverage, makeSubmission, meaningful, objectInput, proofMap, type Criterion } from "./submission";
import { taskFor, taskHolds, type Pilot } from "./workflow";

function text(value:unknown,label:string):string {
  if (!meaningful(value)) throw Error("Supply "+label+".");
  return value.trim();
}
function revisedCriteria(value:unknown):Criterion[] {
  if (!Array.isArray(value) || !value.length) throw Error("Supply a non-empty list of criteria.");
  const ids=new Set<string>();
  return value.map(entry=>{
    const c=objectInput(entry);
    const id=text(c.id,"a criterion ID");
    if (!/^[a-zA-Z0-9._-]+$/.test(id) || ids.has(id)) throw Error("Each criterion needs a unique stable ID.");
    ids.add(id);
    return {id,outcome:text(c.outcome,"an observable outcome"),proof:text(c.proof,"expected proof")};
  });
}
function flagConsumers(p:Pilot,source:string,actor:string,visited=new Set<string>()):void {
  if (visited.has(source)) return;
  visited.add(source);
  for (const edge of p.plan.deliverables.filter(d=>d.dependsOn===source)) {
    const consumer=taskFor(p,edge.source);
    const producer=taskFor(p,source);
    delete consumer.work.disposition[producer.spec.id];
    if (consumer.work.state!=="ready") {
      consumer.work.pause="Recheck "+edge.result+" after "+p.titles.get(producer.spec.id)+" was reopened.";
      consumer.work.revision++;
      note(p,actor,"prerequisite reopened",consumer.spec.id,consumer.work.pause);
      flagConsumers(p,edge.source,actor,visited);
    }
  }
}
export function reviewAction(p:Pilot,who:PilotRole,action:string,args:PilotArgs,mutations:MutationService,db:Database,cwd:string):Record<string,unknown> {
  if (action==="close") {
    requireLead(who);
    if (p.state.featureProof) return {state:"accepted",proof:p.state.featureProof,next:"complete"};
    for (const [key,spec] of Object.entries(p.plan.tasks)) {
      const work=p.state.tasks[spec.id]!;
      if (work.state!=="accepted" || taskHolds(p,key,work).length) throw Error("Resolve and accept every promised result before closing.");
    }
    const proof=proofMap(args.input,p.plan.criteria);
    checkCoverage(p.plan.criteria,proof);
    p.state.featureProof=proof;
    mutations.updateEpic(p.row.epic_id,{status:"done"});
    note(p,who.name,"close",null,"Verified the feature against its criteria.");
    return {state:"accepted",proof,next:"complete"};
  }
  const {spec,key,work}=taskFor(p,args.task??who.taskId??undefined);
  const criteria=work.criteria??spec.criteria;
  const last=work.submissions.at(-1);
  if (action==="reopen" || action==="criteria") {
    requireLead(who);
    const reason=text(args.text,"the reason for this change");
    if (action==="criteria") {
      work.criteria=revisedCriteria(args.input);
      work.criteriaRevision++;
    }
    if (work.state==="accepted") {
      mutations.updateTask(spec.id,{status:"in_progress"});
      if (p.row.status==="done") mutations.updateEpic(p.row.epic_id,{status:"in_progress"});
      flagConsumers(p,key,who.name);
    }
    work.state=work.worker?"returned":"ready";
    work.review=null;
    work.availableAt=null;
    delete work.delivery;
    p.state.featureProof=null;
    work.revision++;
    note(p,who.name,action,spec.id,reason);
    return {task:spec.id,state:work.state,criteriaRevision:work.criteriaRevision,next:"resume"};
  }
  if (action==="continue") {
    requireLead(who);
    const reason=text(args.text,"the lead's disposition");
    if (args.ref) {
      const source=taskFor(p,args.ref);
      if (!p.plan.deliverables.some(d=>d.source===key && d.dependsOn===source.key) || work.state==="ready") throw Error("Choose a prerequisite of already assigned work.");
      work.disposition[source.spec.id]=reason;
    }
    work.pause=null;
    work.revision++;
    note(p,who.name,"continue",spec.id,reason);
    return {state:work.state,next:"resume"};
  }
  if (action==="deliver") {
    requireLead(who);
    if (work.state!=="accepted" || !last || args.ref!==last.id) throw Error("Identify the currently accepted submission with --ref.");
    checkCommits(cwd,last.commits);
    const target=text(args.target,"the consumer-accessible commit or fixture location");
    work.delivery=verifyDelivery(cwd,target,last,args.input);
    work.availableAt=target;
    work.revision++;
    note(p,who.name,"delivered",spec.id,work.availableAt);
    return {availableAt:work.availableAt,next:"resume"};
  }
  const holds=taskHolds(p,key,work);
  if (holds.length) throw Error("Task is held: "+holds.join(" / "));
  if (action==="subtask" || action==="submit") {
    requireAssignee(who,spec.id,work,p.row.lead_name);
    if (!["active","returned",...(action==="submit"?["review"]:[])].includes(work.state)) throw Error("Claim the assigned task before working on it.");
    if (action==="subtask") {
      const id=text(args.ref,"a subtask ID");
      const child=db.query<{status:string},[string,string]>("SELECT status FROM subtasks WHERE task_id=? AND id=?").get(spec.id,id);
      if (!child) throw Error("Choose an ordinary subtask from this assignment.");
      const evidence=text(args.text,"the subtask verification");
      if (child.status==="done") return {id,state:"done"};
      if (child.status!=="in_progress") mutations.updateSubtask(id,{status:"in_progress"});
      mutations.updateSubtask(id,{status:"done"});
      note(p,who.name,"verified subtask",spec.id,id+" "+evidence);
    } else {
      const submitted=makeSubmission(cwd,args.input,criteria,work.criteriaRevision,work.worker!.id,who.name);
      work.submissions.push(submitted);
      work.state="review";
      work.review=null;
      note(p,who.name,"submit",spec.id,submitted.id);
    }
    work.revision++;
    return {task:spec.id,state:work.state,submission:work.submissions.at(-1)?.id,next:action==="submit"?"await lead review":"submit"};
  }
  if (action!=="review") requireLead(who);
  if (!last || last.id!==args.ref || last.criteriaRevision!==work.criteriaRevision || last.assignment!==work.worker?.id) {
    throw Error("Submission is stale. Inspect the current submission: "+(last?.id??"none"));
  }
  if (action==="accept" && work.state==="accepted") return {state:"accepted",submission:last.id,next:"resume"};
  if (work.state!=="review") throw Error("This submission is no longer awaiting review.");
  const reason=text(args.text,"the review finding");
  if (action==="review") {
    if (who.kind!=="reviewer" || who.taskId!==spec.id || who.name===last.author) throw Error("This review requires the assigned independent reviewer.");
    work.review={submissionId:last.id,actor:who.name,proof:reason};
  } else if (action==="return" || action==="accept") {
    if (action==="return") {
      if (!criteria.some(c=>c.id===args.criterion)) throw Error("Name the unmet criterion with --criterion.");
      work.state="returned";
    } else {
      checkCoverage(criteria,last.evidence);
      checkCommits(cwd,last.commits);
      if (last.gaps.length) throw Error("Resolve the submitted gaps before acceptance.");
      if (spec.independentReview && work.review?.submissionId!==last.id) throw Error("Await independent review of this exact submission.");
      if (db.query("SELECT 1 FROM subtasks WHERE task_id=? AND status!='done' LIMIT 1").get(spec.id)) throw Error("Verify every open subtask before acceptance.");
      mutations.updateTask(spec.id,{status:"done"});
      work.state="accepted";
      if (args.target) work.delivery=verifyDelivery(cwd,args.target,last,args.input);
      work.availableAt=args.target??null;
    }
    work.verdicts.push({submissionId:last.id,actor:who.name,decision:action,criterion:args.criterion??null,reason,at:Date.now()});
  } else throw Error("Unknown pilot action.");
  work.revision++;
  note(p,who.name,action,spec.id,last.id+" "+reason);
  return {state:work.state,submission:last.id,next:action==="return"?"resubmit":action==="review"?"lead review":"resume"};
}
