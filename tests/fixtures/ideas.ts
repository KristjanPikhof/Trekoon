import type { IdeaComment, IdeaEvent, IdeaRecord, IdeaThread } from "../../src/domain/ideas";

export const openIdea: IdeaRecord = {
  id: "22ae34ea-b3a0-4cdc-b4d3-0097b80a0d70", title: "Remember board filters", description: "",
  status: "open", createdAt: 1760000000000, updatedAt: 1760000000000, revision: 1,
  commentCount: 0, epicId: null, taskIds: [],
};

export const ideaComment: IdeaComment = {
  id: "7ffcc400-783b-4b54-aa57-d0adee22c74c", ideaId: openIdea.id, author: "board user",
  text: "Remember them per repository.\nInclude a Reset filters action.", createdAt: 1760000000001,
};

const discussed: IdeaRecord = { ...openIdea, revision: 2, updatedAt: ideaComment.createdAt, commentCount: 1 };
export const ideaThread: IdeaThread = { ...discussed, comments: [ideaComment] };
export const plannedIdea: IdeaRecord = {
  ...discussed, status: "planned", revision: 3, updatedAt: 1760000000002,
  epicId: "41e49931-c9cc-48f1-a315-cd4ce3625e9d",
  taskIds: ["1f9aa314-46c0-4967-9187-d2f656798e80", "cc9afdec-2fc4-489b-8042-e0334c3eb44f"],
};

// For each row entity_kind = 'idea', entity_id = fields.id, payload = { fields }.
export const ideaEvents: readonly IdeaEvent[] = [
  { operation: "idea.created", fields: openIdea },
  { operation: "idea.commented", fields: { ...discussed, comment: ideaComment, requestId: "comment-1" } },
  { operation: "idea.planned", fields: plannedIdea },
];
