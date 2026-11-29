import { bootBoard } from "./app.js";

const runtimeRoot = document.querySelector("[data-board-runtime-root]");

if (!(runtimeRoot instanceof HTMLElement)) {
  throw new Error("Board shell could not find the runtime mount root.");
}

await bootBoard(runtimeRoot);
