import { expect, mock, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { createIdeasList } from "../../src/board/assets/components/IdeasList.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { createEpicHeader } from "../../src/board/assets/components/TopBar.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { detailNavigation } from "../../src/board/assets/components/helpers.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { createStore } from "../../src/board/assets/state/store.js";
import { openIdea, plannedIdea } from "../fixtures/ideas";

function mount() {
  const results = { innerHTML: "", scrollTop: 0, contains: () => false };
  const footer = { innerHTML: "", contains: () => false };
  const input = {
    value: "", readOnly: false, focus: mock(), setAttribute: mock(), removeAttribute: mock(),
    form: { reset() { input.value = ""; } },
  };
  const feedback = { textContent: "" };
  const send = { disabled: false };
  const elements = new Map<string, object>([
    [".task-list", results], ["[data-idea-title]", input], ["#idea-feedback", feedback], ['[type="submit"]', send],
    [".idea-selection", footer],
  ]);
  const host = { innerHTML: "", ownerDocument: { activeElement: input }, querySelector: (key: string) => elements.get(key) };
  const list = createIdeasList().mount(host);
  const model = createStore({ ideas: [
    { ...openIdea, title: "Filters <&>" },
    { ...openIdea, id: "second", createdAt: openIdea.createdAt + 1, title: "Other", descriptionPreview: "Find <drafts>" },
    { ...plannedIdea, id: "planned", title: "Already covered" },
  ] });
  const update = (patch: object) => {
    list.update(model.syncState({ screen: "ideas", ...patch }));
    return results.innerHTML;
  };
  return { list, model, input, feedback, send, update, footer, host };
}

test("Ideas use the Epic tab symbols and compact toolbar for quick entry and selection", () => {
  const { host, footer, model, update } = mount();
  const heading = { innerHTML: "", querySelector: () => null };
  const header = createEpicHeader().mount(heading);
  update({ selectedIdeaIds: new Set([openIdea.id]) });
  header.update({ state: model.getBoardState(), workspaceName: "Example" });
  expect(heading.innerHTML.match(/class="frame-symbol symbol-/g)).toHaveLength(3);
  expect(heading.innerHTML).toContain('data-idea-status="open" aria-current="page"');
  expect(host.innerHTML).toMatch(/<form class="task-toolbar" data-create-idea[^>]*>\s*<input [^>]*data-idea-title/);
  expect(host.innerHTML).toMatch(/class="task-tool task-tool--primary"><svg [^>]*class="frame-icon".*Add idea/);
  expect(footer.innerHTML).toContain('class="task-tool task-tool--primary" data-copy-idea-prompt="selection"');
});

test("detail neighbors follow visible rows as search, status and live changes narrow the list", () => {
  const { model, update } = mount();
  function navigation() {
    const { selectedIdea, visibleIdeas } = model.getBoardState();
    return detailNavigation(selectedIdea, visibleIdeas, "Idea");
  }
  update({ ideaModalOpen: true, selectedIdeaId: "second" });
  expect(navigation()).toEqual({ position: "Idea 1 of 2", previous: undefined, next: openIdea.id });
  update({ selectedIdeaId: openIdea.id });
  expect(navigation()).toEqual({ position: "Idea 2 of 2", previous: "second", next: undefined });
  update({ search: " FILTERS " });
  expect(navigation()).toEqual({ position: "Idea 1 of 1", previous: undefined, next: undefined });
  model.applySnapshotDelta({ ideas: [plannedIdea] });
  expect(navigation()).toEqual({ position: "Outside current results" });
  update({ search: "", ideaStatus: "planned" });
  expect(navigation()).toEqual({ position: "Idea 2 of 2", previous: "planned", next: undefined });
});

test("newest first with separate open and select controls; search covers escaped titles, IDs and previews", () => {
  const { update, input } = mount();
  input.value = "Pending title";
  const open = update({});
  expect(open.indexOf("Other")).toBeLessThan(open.indexOf("Filters &lt;&amp;&gt;"));
  expect(open).toContain("Find &lt;drafts&gt;");
  expect(open).toContain("<time");
  expect(open).toMatch(/data-select-idea="second"[^>]*><\/label>\s*<button [^>]*data-open-idea="second"/);
  expect(open).not.toMatch(/data-task-id|draggable|data-drop-status|Assignee|Already covered/);
  expect(update({ search: " DRAFTS " })).toContain("1 idea");
  expect(update({ search: openIdea.id })).toContain("Filters &lt;&amp;&gt;");
  expect(update({ search: "missing" })).toContain("Clear search");
  const planned = update({ search: "", ideaStatus: "planned" });
  expect(planned).toContain('data-open-idea="planned"');
  expect(planned).not.toContain("data-select-idea");
  expect(update({ ideaStatus: "archived" })).toContain("No archived ideas yet.");
  expect(input.value).toBe("Pending title");
});

test("the selection count and lost ideas stay visible even when no checked rows match", () => {
  const { model, update, footer } = mount();
  update({});
  expect(footer.innerHTML).toBe("");
  expect(update({ selectedIdeaIds: new Set([openIdea.id, "second"]), search: "drafts" })).toMatch(/data-select-idea="second"[^>]*checked/);
  expect(footer.innerHTML).toContain("2 selected · 1 hidden");
  expect(footer.innerHTML).toContain("Copy epic prompt (2)");
  update({ search: "none" });
  expect(footer.innerHTML).toContain("2 selected · 2 hidden");
  model.applySnapshotDelta({ ideas: [plannedIdea] });
  update({});
  expect(footer.innerHTML).toContain("1 selected idea is no longer open");
  expect(footer.innerHTML).toContain("1 selected · 1 hidden");
  expect(footer.innerHTML).toContain("Confirm selection (1)");
  expect(footer.innerHTML).not.toContain("data-copy-idea-prompt");
  model.applySnapshotDelta({ deletedIdeaIds: ["second"] });
  update({ search: "", ideaStatus: "planned" });
  expect(footer.innerHTML).toContain("2 selected ideas are no longer open");
  expect(footer.innerHTML).toContain("0 selected");
  expect(footer.innerHTML).toContain("data-clear-idea-selection");
  expect(footer.innerHTML).not.toMatch(/data-confirm-idea-selection|data-copy-idea-prompt/);
});

test("quick add keeps the title until acknowledgement and retries with the same key", () => {
  const { list, model, update, input, feedback, send } = mount();
  type Callbacks = { requestId: string; onSuccess(): void; onError(): void };
  const createIdea = mock((_input: { title: string }, _options: Callbacks) => {});
  const submit = () => list.submit({ createIdea });
  update({});
  input.value = "   ";
  submit();
  expect(createIdea).not.toHaveBeenCalled();
  expect(feedback.textContent).toContain("Enter a title");
  expect(input.focus).toHaveBeenCalledTimes(1);
  input.value = "  New note  ";
  list.edit();
  model.store.isMutating = true;
  submit();
  submit();
  expect(createIdea).toHaveBeenCalledTimes(1);
  const [payload, pending] = createIdea.mock.calls[0]!;
  expect(payload).toEqual({ title: "New note" });
  expect(pending.requestId).toBeTruthy();
  expect(input.focus).toHaveBeenCalledTimes(2);
  expect(input.readOnly).toBe(true);
  pending.onError();
  expect(input.readOnly).toBe(false);
  expect(send.disabled).toBe(false);
  expect(feedback.textContent).toContain("try again");
  expect(input.value).toBe("  New note  ");
  submit();
  const retry = createIdea.mock.calls[1]![1];
  expect(retry.requestId).toBe(pending.requestId);
  submit();
  expect(createIdea).toHaveBeenCalledTimes(2);
  retry.onSuccess();
  expect(input.readOnly).toBe(false);
  expect(input.value).toBe("");
  input.value = "Next note";
  list.edit();
  submit();
  const next = createIdea.mock.calls[2]![1];
  expect(next.requestId).not.toBe(retry.requestId);
  pending.onSuccess(); // A late callback cannot clear a different capture.
  expect(input.value).toBe("Next note");
  expect(send.disabled).toBe(true);
  update({ ideaStatus: "archived", search: "query" });
  next.onSuccess();
  expect(input.value).toBe("");
  expect(feedback.textContent).toContain("saved to Open");
  expect(model.store.search).toBe("query");
});
