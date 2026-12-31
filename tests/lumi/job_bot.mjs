// A worker who never makes a mistake: the perfect log for a shift (tests, and the browser test's autopilot).
import { createRequire } from "node:module";
const J = createRequire(import.meta.url)("../../public/lumi/lumi-pet/job-rules.js");

export function perfect(job, seed) {
  const p = J.plan(job, seed);
  if (job === "janitor") return p.floors.map((f) => f.way.slice(1).map(([x, y], i) => Object.keys(J.DIRS).find((d) => f.way[i][0] + J.DIRS[d][0] === x && f.way[i][1] + J.DIRS[d][1] === y)).join("")).join(""); // the way each floor was made
  if (job === "barista") return p.customers.map((c) => [...c.order, Math.round(c.line * c.fill)]); // right to the line
  if (job === "books") return p.pages.map((x) => x.wrong);                 // the wrong line on every receipt
  return p.calls.map((c, i) => [Math.round(c.at + 1), i, c.line]);          // the moment it rings
}
