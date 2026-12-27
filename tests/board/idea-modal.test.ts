import { expect, mock, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { createIdeaModal, followCommentRevision, ideaEdit, readIdeaDraft, renderIdeaComments, renderIdeaDetails, sendIdeaComment } from "../../src/board/assets/components/IdeaModal.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { saveDraft } from "../../src/board/assets/components/ConversationThread.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { createBoardActions } from "../../src/board/assets/state/actions.js";
import { ideaComment, ideaThread, openIdea, plannedIdea } from "../fixtures/ideas";

test("idea details lead with the list position, title, status and dates, then the task brief", () => {
  const idea = { ...openIdea, description: "Open `filters.ts` first.\n\nCheck <saved> filters." };
  const html = renderIdeaDetails({ idea, snapshot: {}, position: "Idea 2 of 3" });
  expect(html).toMatch(/task-index.*Idea 2 of 3.*<h2>Remember board filters<\/h2>.*Status.*detail-badge.*Open.*Created.*Updated.*detail-brief/s);
  expect(html).toContain("Open <code>filters.ts</code> first.");
  expect(html).toContain("<p>Check &lt;saved&gt; filters.</p>");
  expect(html).not.toContain("<h3>Description</h3>");
  expect(renderIdeaDetails({ idea: openIdea, snapshot: {} })).not.toContain("detail-brief");
});

test("comments share the conversation date separators and bylines without task or epic labels", () => {
  const comments = [12, 14, 36].map((hour, i) => ({
    ...ideaComment, id: String(i), createdAt: new Date(2026, 11, 20, hour).getTime(),
  }));
  const html = renderIdeaComments(comments);
  expect(html.match(/class="thread-date"/g)).toHaveLength(2);
  expect(html.match(/class="thread-avatar">B/g)).toHaveLength(3);
  expect(html.match(/<strong>board user<\/strong>\s*<span class="thread-tag">Comment<\/span>\s*<time /g)).toHaveLength(3);
  expect(html).not.toMatch(/Epic|data-task-id|Revision/);
});

test("idea history shows complete escaped comments and author times in the order received", () => {
  const long = "Long comment\n".repeat(100);
  const next = { ...ideaComment, id: "second", author: "<Other>", text: long + "<last>", createdAt: ideaComment.createdAt + 1 };
  const html = renderIdeaComments([ideaComment, next]);
  expect(html).toContain(ideaComment.text);
  expect(html).toContain(long + "&lt;last&gt;");
  expect(html).not.toContain("<Other>");
  expect(html.indexOf(ideaComment.author)).toBeLessThan(html.indexOf("&lt;Other&gt;"));
  expect(html).toContain(new Date(ideaComment.createdAt).toISOString());
  expect(html).toContain(new Date(next.createdAt).toISOString());
  expect(renderIdeaComments([])).toContain("No comments yet");
});

test("planned details link only to the covering tasks in the linked epic and keep the original note", () => {
  const idea = { ...plannedIdea, title: "Filters <&>", description: "Remember my choices.\n<note>" };
  const snapshot = {
    epics: [{ id: idea.epicId, title: "Saved <filters>" }],
    tasks: [
      { id: idea.taskIds[0], epicId: idea.epicId, title: "Store & restore" },
      { id: idea.taskIds[1], epicId: "elsewhere", title: "Foreign task" },
      { id: "other", epicId: idea.epicId, title: "Unrelated task" },
    ],
  };
  const html = renderIdeaDetails({ idea, snapshot });
  const archived = renderIdeaDetails({ idea: { ...idea, status: "archived" }, snapshot });
  expect(archived.match(/href="[^"]+"/g)).toEqual(html.match(/href="[^"]+"/g));
  expect(archived).toContain("Archived");
  expect(html).toContain(`href="#epic=${idea.epicId}"`);
  expect(html).toContain(`href="#epic=${idea.epicId}&amp;task=${idea.taskIds[0]}"`);
  expect(html).toContain("Store &amp; restore");
  expect(html).toContain("Remember my choices.\n&lt;note&gt;");
  expect(html).toContain("Saved &lt;filters&gt;");
  expect(html).toContain("Task unavailable");
  expect(html).not.toMatch(/Foreign task|Unrelated task|<note>|<filters>/);
  expect(renderIdeaDetails({ idea: openIdea, snapshot: {} })).not.toMatch(/href=|Assignee|task-id/);
});

test("a draft pins its starting revision and only carries changed fields across explicit review", () => {
  const original = { ...openIdea, title: "[redacted]", maskedFields: ["title"], description: "First\r\nMore" };
  const edit = ideaEdit(original);
  edit.description += "\nDraft";
  const patchIdea = mock();
  const actions = createBoardActions({ model: {}, api: { patchIdea } });
  const next = { ...ideaThread, title: "New title", description: original.description };
  actions.editIdea(edit.original, edit);
  expect(patchIdea).toHaveBeenCalledWith(openIdea.id, 1, { description: "First\nMore\nDraft" }, undefined);
  const reviewed = ideaEdit(next, edit);
  expect(reviewed).toMatchObject({ title: "New title", description: edit.description, original: { revision: 2 } });
  actions.editIdea(reviewed.original, reviewed);
  expect(patchIdea).toHaveBeenLastCalledWith(openIdea.id, 2, { description: edit.description }, undefined);
  const rename = ideaEdit({ ...openIdea, description: "[local file]\rMore", maskedFields: ["description"] });
  rename.title = "Rename";
  rename.description += "!";
  actions.editIdea(rename.original, rename);
  expect(patchIdea).toHaveBeenLastCalledWith(openIdea.id, 1, { title: "Rename" }, undefined);
});

test("a new comment keeps an open edit current, but a changed title or description still needs review", () => {
  const edit = { ...ideaEdit(openIdea), description: "Draft" };
  expect(followCommentRevision(edit, { ...openIdea, revision: 2 })).toBe(true);
  expect(edit).toMatchObject({ description: "Draft", original: { revision: 2, title: openIdea.title } });
  expect(followCommentRevision(edit, { ...openIdea, revision: 3, title: "Renamed" })).toBe(false);
  expect(edit.original.revision).toBe(2);
  expect(followCommentRevision({ ...edit, saving: true }, { ...openIdea, revision: 4 })).toBe(false);
  expect(followCommentRevision(null, { ...openIdea, revision: 4 })).toBe(false);
});

test("reload restores only the comment draft for its own repository and idea", () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  const values = new Map<string, string>();
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: {
    getItem: values.get.bind(values), setItem: values.set.bind(values), removeItem: values.delete.bind(values),
  } });
  try {
    const draft = readIdeaDraft("project", openIdea.id);
    draft.edit = { ...ideaEdit(openIdea), description: "Pending" };
    draft.text = "Reply";
    saveDraft(draft.key, draft);
    expect(readIdeaDraft("project", openIdea.id)).toMatchObject({ text: "Reply", edit: null });
    expect(readIdeaDraft("other", openIdea.id).text).toBe("");
    expect(readIdeaDraft("project", "other").text).toBe("");
    draft.text = "";
    saveDraft(draft.key, draft);
    expect(values.size).toBe(0);
  } finally {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});

test("the composer keeps a failed multiline draft for retry and clears it only after delivery", () => {
  const editor = { name: "comment", value: "", focus: mock(), setAttribute: mock() };
  const send = { disabled: false, textContent: "" };
  const count = { textContent: "" };
  const controls = new Map<string, object>([
    ['[data-idea-form="comment"]', { elements: { comment: editor } }], [".thread-send", send],
    [".thread-load", { querySelector: () => ({}) }],
  ]);
  const host = {
    innerHTML: "", ownerDocument: { activeElement: null }, contains: () => false,
    querySelector: (key: string) => controls.get(key) ?? { dataset: {} },
    querySelectorAll: (key: string) => key === ".thread-count" ? [count] : [],
  };
  type Options = { requestId: string; onSuccess(): void; onError(): void };
  const postIdeaComment = mock((_id: string, _text: string, _options: Options) => {});
  const modal = createIdeaModal({ postIdeaComment }).mount(host);
  const update = (thread: typeof ideaThread = { ...openIdea, comments: [] }) => modal.update({
    ideaModalOpen: true, selectedIdea: thread, visibleIdeas: [thread], ideaThread: thread,
  }, { repositoryId: "test" });
  const input = (value: string) => {
    editor.value = value;
    modal.input(editor);
  };
  update();
  expect(host.innerHTML).toMatch(/id="idea-comment"[^>]*rows="2"/);
  input(" \n ");
  expect(send.disabled).toBe(true);
  modal.submit("comment");
  expect(postIdeaComment).not.toHaveBeenCalled();
  input(ideaComment.text);
  modal.submit("comment");
  expect(send.disabled).toBe(true);
  const [id, text, attempt] = postIdeaComment.mock.calls[0]!;
  expect([id, text]).toEqual([openIdea.id, ideaComment.text]);
  attempt.onError();
  update();
  expect(editor.value).toBe(ideaComment.text);
  expect(send).toMatchObject({ disabled: false, textContent: "Retry" });
  modal.submit("comment");
  const retry = postIdeaComment.mock.calls[1]![2];
  expect(retry.requestId).toBe(attempt.requestId);
  retry.onSuccess();
  update(ideaThread);
  expect(editor.value).toBe("");
  expect(send.disabled).toBe(true);
  expect(Number(count.textContent)).toBe(1);
  input("Another reply");
  modal.submit("comment");
  input("Another reply\n\n");
  postIdeaComment.mock.calls[2]![2].onSuccess();
  update(ideaThread);
  expect(editor.value).toBe("Another reply\n\n");
  expect(send.textContent).toBe("Post comment");
  update({ ...ideaThread, status: "archived" });
  expect(send.disabled).toBe(true);
  expect(editor).toMatchObject({ value: "Another reply\n\n", readOnly: true });
  modal.submit("comment");
  expect(postIdeaComment).toHaveBeenCalledTimes(3);
});

test("comment double submit, failed send and retry share one key and an old success leaves later typing intact", () => {
  type Options = { requestId: string; onSuccess(): void; onError(): void };
  const postIdeaComment = mock((_id: string, _text: string, _options: Options) => {});
  const draft = { key: "test:idea", text: "  Keep my draft.  ", attempt: null, sending: false, feedback: "" };
  const send = () => sendIdeaComment({ postIdeaComment }, openIdea.id, draft);
  send();
  send();
  expect(postIdeaComment).toHaveBeenCalledTimes(1);
  const [id, text, attempt] = postIdeaComment.mock.calls[0]!;
  expect([id, text]).toEqual([openIdea.id, "Keep my draft."]);
  attempt.onError();
  expect(draft).toMatchObject({ text: "  Keep my draft.  ", sending: false });
  send();
  const retry = postIdeaComment.mock.calls[1]![2];
  expect(retry.requestId).toBe(attempt.requestId);
  draft.text = "Second comment";
  draft.attempt = null;
  retry.onSuccess();
  expect(draft.text).toBe("Second comment");
  send();
  const next = postIdeaComment.mock.calls[2]![2];
  expect(next.requestId).not.toBe(attempt.requestId);
  next.onSuccess();
  expect(draft).toMatchObject({ text: "", sending: false, attempt: null });
});
