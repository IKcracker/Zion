// Accessibility audit of the running web app (ZION-127).
//
// Drives headless Chrome over the DevTools protocol (no browser-automation dependency), signs in
// with an account you give it, runs axe-core's WCAG 2.2 A and AA rules on each page, and also
// reports pages wider than the screen and errors in the browser console.
//
//   A11Y_EMAIL=… A11Y_PASSWORD=… node --env-file=.env scripts/a11y/audit.mjs --slug <org-slug>
//
//   --slug <org-slug>   audit the workspace pages of this organisation (the account must belong)
//   --base <url>        web app address (default http://localhost:3000)
//   --mobile            390×844 instead of 1280×800
//   --scheme light|dark the colour scheme to render (default dark); run both before a release
//   --only <a,b>        audit only pages whose name is listed
//   --cookie <n=v>      set a cookie first, e.g. zion-scope-<org-id>=<project-id>.<env-id> to
//                       audit with the header's project and environment chosen (repeatable)
//   [path …]            extra paths to audit, e.g. w/acme/tickets/<id>
//
// Without A11Y_EMAIL only the public pages are audited. Needs the local stack running, and
// Chrome (CHROME_PATH overrides the usual locations). Exits 1 when a page has a serious or
// critical violation, is wider than the screen, or logs a console error.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const args = process.argv.slice(2);
const flag = (name) => {
  const at = args.indexOf(name);
  if (at === -1) return undefined;
  return args.splice(at, 2)[1];
};
const slug = flag("--slug");
const base = (flag("--base") ?? "http://localhost:3000").replace(/\/$/, "");
const only = flag("--only")?.split(",");
const scheme = flag("--scheme") === "light" ? "light" : "dark";
const mobile = args.includes("--mobile") && args.splice(args.indexOf("--mobile"), 1).length > 0;
const extraCookies = [];
for (let cookie = flag("--cookie"); cookie; cookie = flag("--cookie")) extraCookies.push(cookie);
const [width, height] = mobile ? [390, 844] : [1280, 800];

const PUBLIC_PAGES = ["", "features", "pricing", "docs", "privacy", "terms", "login", "register"];
const WORKSPACE_PAGES = [
  "",
  "clients",
  "projects",
  "tickets",
  "debugging",
  "ai",
  "knowledge",
  "agents",
  "workflows",
  "mcp",
  "approvals",
  "notifications",
  "reports",
  "usage",
  "agent-runs",
  "activity",
  "team",
  "settings",
  "settings/billing",
  "settings/data",
  "feedback",
];
const pages = [
  ...PUBLIC_PAGES,
  ...(process.env.A11Y_EMAIL ? ["workspaces", "account"] : []),
  ...(slug && process.env.A11Y_EMAIL ? WORKSPACE_PAGES.map((p) => `w/${slug}${p && `/${p}`}`) : []),
  ...args,
].filter((p) => !only || only.includes(p || "home"));

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** The session cookie @supabase/ssr reads, built from a password sign-in. */
async function sessionCookies() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and …_ANON_KEY are not set.");
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: key, "content-type": "application/json" },
    body: JSON.stringify({ email: process.env.A11Y_EMAIL, password: process.env.A11Y_PASSWORD }),
  });
  const session = await response.json();
  if (!session.access_token) throw new Error("Sign-in failed for A11Y_EMAIL.");
  const name = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  const value = `base64-${Buffer.from(JSON.stringify(session)).toString("base64url")}`;
  const chunks = value.match(/.{1,3180}/g);
  return chunks.length === 1 ? [[name, value]] : chunks.map((c, i) => [`${name}.${i}`, c]);
}

function chromePath() {
  const candidates = [
    process.env.CHROME_PATH,
    "C:/Program Files/Google/Chrome/Application/chrome.exe",
    "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  const found = candidates.find((p) => p && existsSync(p));
  if (!found) throw new Error("Chrome not found. Set CHROME_PATH.");
  return found;
}

const axeSource = readFileSync(
  fileURLToPath(new URL("../../node_modules/axe-core/axe.min.js", import.meta.url)),
  "utf8",
);
const profile = mkdtempSync(join(tmpdir(), "zion-a11y-"));
const port = 9300 + Math.floor(Math.random() * 600);
const chrome = spawn(
  chromePath(),
  [
    "--headless=new",
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    "--no-first-run",
    "--disable-gpu",
    "--hide-scrollbars",
    "about:blank",
  ],
  { stdio: "ignore" },
);

let failed = false;
try {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    await sleep(250);
    try {
      const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
      target = targets.find((t) => t.type === "page");
    } catch {
      // Chrome is still starting.
    }
  }
  if (!target) throw new Error("Chrome did not start.");
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));
  let nextId = 0;
  const waiting = new Map();
  const listeners = new Set();
  socket.onmessage = (message) => {
    const data = JSON.parse(message.data);
    if (data.id) {
      waiting.get(data.id)?.(data);
      waiting.delete(data.id);
    } else for (const listener of listeners) listener(data);
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      waiting.set(++nextId, resolve);
      socket.send(JSON.stringify({ id: nextId, method, params }));
    });
  const evaluate = async (expression) =>
    (await send("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true })).result
      ?.result?.value;

  let consoleErrors = [];
  listeners.add((event) => {
    if (event.method === "Runtime.exceptionThrown")
      consoleErrors.push(
        event.params.exceptionDetails.exception?.description ?? event.params.exceptionDetails.text,
      );
    if (event.method === "Log.entryAdded" && event.params.entry.level === "error")
      consoleErrors.push(event.params.entry.text);
    if (event.method === "Runtime.consoleAPICalled" && event.params.type === "error")
      consoleErrors.push(event.params.args.map((a) => a.value ?? a.description ?? "").join(" "));
  });
  for (const domain of ["Page", "Log", "Runtime", "Network"]) await send(`${domain}.enable`);
  if (process.env.A11Y_EMAIL)
    for (const [name, value] of await sessionCookies())
      await send("Network.setCookie", { name, value, url: base, path: "/", sameSite: "Lax" });
  for (const cookie of extraCookies) {
    const [name, ...value] = cookie.split("=");
    await send("Network.setCookie", {
      name,
      value: value.join("="),
      url: base,
      path: "/",
      sameSite: "Lax",
    });
  }
  await send("Emulation.setEmulatedMedia", {
    features: [{ name: "prefers-color-scheme", value: scheme }],
  });
  await send("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    deviceScaleFactor: 1,
    mobile,
  });

  const totals = new Map();
  for (const path of pages) {
    consoleErrors = [];
    const loaded = new Promise((resolve) => {
      const listener = (event) => {
        if (event.method !== "Page.loadEventFired") return;
        listeners.delete(listener);
        resolve();
      };
      listeners.add(listener);
    });
    await send("Page.navigate", { url: `${base}/${path}` });
    await Promise.race([loaded, sleep(20_000)]);
    await sleep(2000); // streamed content and client components settle
    await evaluate(axeSource);
    const result = await evaluate(`axe.run(document, {
      runOnly: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"],
      resultTypes: ["violations"],
    }).then((r) => ({
      at: location.pathname,
      title: document.title,
      scrollWidth: document.documentElement.scrollWidth,
      violations: r.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        help: v.help,
        nodes: v.nodes.length,
        example: v.nodes[0].target.join(" "),
        summary: (v.nodes[0].failureSummary || "").split("\\n").slice(1, 2).join(" ").trim(),
        pairs: [...new Set(v.nodes.map((n) => {
          const d = n.any.find((c) => c.data && c.data.fgColor)?.data;
          return d ? d.fgColor + " on " + d.bgColor + " (" + d.contrastRatio + ")" : null;
        }).filter(Boolean))],
      })),
    }))`);
    if (!result) {
      console.log(`FAIL  /${path}  the page could not be audited`);
      failed = true;
      continue;
    }
    const tooWide = result.scrollWidth > width;
    const blocking = result.violations.filter((v) => ["serious", "critical"].includes(v.impact));
    const bad = tooWide || blocking.length > 0 || consoleErrors.length > 0;
    failed ||= bad;
    console.log(`${bad ? "FAIL" : "ok  "}  ${result.at}  (${result.title})`);
    if (tooWide)
      console.log(`        wider than the screen: ${result.scrollWidth}px of ${width}px`);
    for (const v of result.violations) {
      totals.set(v.id, (totals.get(v.id) ?? 0) + v.nodes);
      console.log(`        ${v.impact}: ${v.id} ×${v.nodes} — ${v.help}`);
      console.log(`          e.g. ${v.example}${v.summary ? ` (${v.summary})` : ""}`);
      if (v.pairs.length > 1) console.log(`          colour pairs: ${v.pairs.join("; ")}`);
    }
    for (const error of new Set(consoleErrors))
      console.log(`        console error: ${String(error).slice(0, 300)}`);
  }
  console.log(
    `\n${pages.length} pages at ${width}×${height}, ${scheme} scheme. ` +
      (totals.size === 0
        ? "No WCAG A/AA violations found by axe-core."
        : `Violations: ${[...totals].map(([id, n]) => `${id} ×${n}`).join(", ")}.`),
  );
  console.log(
    "Automated rules find roughly a third of accessibility problems; keyboard and screen-reader checks by a person are still needed.",
  );
  socket.close();
} finally {
  chrome.kill();
  // Chrome lets go of its profile a moment after it exits (longer on Windows).
  for (let attempt = 0; attempt < 10; attempt++) {
    await sleep(300);
    try {
      rmSync(profile, { recursive: true, force: true });
      break;
    } catch {
      // still locked; try again
    }
  }
}
process.exit(failed ? 1 : 0);
