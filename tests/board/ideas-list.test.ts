import { expect, mock, test } from "bun:test";

// @ts-expect-error Browser modules are plain JavaScript.
import { createIdeasList } from "../../src/board/assets/components/IdeasList.js";
// @ts-expect-error Browser modules are plain JavaScript.
import { createStore } from "../../src/board/assets/state/store.js";
import { openIdea, plannedIdea } from "../fixtures/ideas";

function mount() {
  const results = { innerHTML: "", scrollTop: 0, contains: () => false };
  const input = {
    value: "", focus: mock(), setAttribute: mock(), removeAttribute: mock(),
    form: { reset() { input.value = ""; } },
  };
  const feedback = { textContent: "" };
  const send = { disabled: false };
  const elements = new Map<string, object>([
    [".task-list", results], ["[data-idea-title]", input], ["#idea-feedback", feedback], ['[type="submit"]', send],
  ]);
  const host = { innerHTML: "", ownerDocument: { activeElement: input }, querySelector: (key: string) => elements.get(key) };
  const list = createIdeasList().mount(host);
  const model = createStore({ ideas: [
    { ...openIdea, title: "Filters <&>" },
    { ...openIdea, id: "second", createdAt: openIdea.createdAt + 1, title: "Other", descriptionPreview: "Find <drafts>" },
    { ...plannedIdea, id: "planned", title: "Already covered" },
  ] });
  const update = (patch: object) => {
    model.syncState({ screen: "ideas", ...patch });
    list.update(model.store);
    return results.innerHTML;
  };
  return { list, model, input, feedback, send, update };
}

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

test("quick add validates, retries the same draft once per request and leaves later edits alone", () => {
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
  pending.onError();
  expect(send.disabled).toBe(false);
  expect(input.value).toBe("  New note  ");
  submit();
  const retry = createIdea.mock.calls[1]![1];
  expect(retry.requestId).toBe(pending.requestId);
  input.value = "Next note";
  list.edit();
  submit();
  const next = createIdea.mock.calls[2]![1];
  expect(next.requestId).not.toBe(retry.requestId);
  retry.onSuccess();
  expect(input.value).toBe("Next note");
  expect(send.disabled).toBe(true);
  update({ ideaStatus: "archived", search: "query" });
  next.onSuccess();
  expect(input.value).toBe("");
  expect(feedback.textContent).toContain("saved to Open");
  expect(model.store.search).toBe("query");
});
