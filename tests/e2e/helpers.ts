// Tools for running the real app in a real browser while its database
// connection is cut, frozen or slowed down. No extra packages are needed.

import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import net from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export { sleep };

// Tries again until `check` returns something other than false or undefined.
export async function waitFor<T>(
  what: string,
  check: () => Promise<T | false | undefined> | T | false | undefined,
  timeoutMs = 20_000,
): Promise<T> {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const result = await check();
    if (result !== false && result !== undefined) return result;
    await sleep(50);
  }
  throw new Error(`Timed out waiting for ${what}`);
}

// Next.js starts further processes, which must be stopped too.
function stopProcess(child: ChildProcess) {
  if (child.pid === undefined || child.exitCode !== null) return;
  if (process.platform === "win32") {
    try {
      execFileSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
    } catch {
      // It had already stopped.
    }
  } else {
    process.kill(-child.pid, "SIGKILL");
  }
}

// ---------------------------------------------------------------------------

export type RelayMode = "on" | "off" | "frozen" | "slow";

// Sits between the app and PostgreSQL, so that the connection can be broken
// without touching the database.
export class DatabaseRelay {
  mode: RelayMode = "on";
  private sockets = new Set<net.Socket>();
  private server: net.Server;
  readonly password: string;
  private target: URL;

  constructor(databaseUrl: string) {
    this.target = new URL(databaseUrl);
    this.password = decodeURIComponent(this.target.password);
    this.server = net.createServer((fromApp) => {
      if (this.mode === "off") return fromApp.destroy();
      const toDatabase = net.connect({
        host: this.target.hostname,
        port: Number(this.target.port || 5432),
      });
      for (const socket of [fromApp, toDatabase]) {
        this.sockets.add(socket);
        socket.on("error", () => {}); // expected when we cut the connection
        socket.on("close", () => {
          this.sockets.delete(socket);
          fromApp.destroy();
          toDatabase.destroy();
        });
      }
      const forward = (from: net.Socket, to: net.Socket) =>
        from.on("data", async (data) => {
          if (this.mode === "frozen") return; // lost: nobody ever answers
          if (this.mode === "slow" && from === toDatabase) {
            from.pause();
            await sleep(1_000);
            from.resume();
          }
          if (!to.destroyed) to.write(data);
        });
      forward(fromApp, toDatabase);
      forward(toDatabase, fromApp);
    });
  }

  // Starts the relay and returns the address the app should use.
  async start(): Promise<string> {
    await new Promise<void>((resolve) => this.server.listen(0, "127.0.0.1", resolve));
    const url = new URL(this.target);
    url.hostname = "127.0.0.1";
    url.port = String((this.server.address() as net.AddressInfo).port);
    return url.href;
  }

  set(mode: RelayMode) {
    this.mode = mode;
    if (mode === "off") for (const socket of this.sockets) socket.destroy();
  }

  stop() {
    this.set("off");
    this.server.close();
  }
}

// ---------------------------------------------------------------------------

export type AppMode = "development" | "production";

// Builds the app for "next start". In a OneDrive folder, OneDrive can mark the
// previous build's files read-only, so Next.js can't replace them: that's
// cleared and the build tried once more. Only the build output in .next is touched.
export async function buildForProduction() {
  if (process.env.E2E_BUILT) return; // "npm run build" was just run, so that test files can run side by side
  const build = () => execFileSync(process.execPath, ["node_modules/next/dist/bin/next", "build"]);
  try {
    build();
  } catch {
    if (process.platform === "win32") {
      execFileSync("attrib", ["-R", ".next\\*", "/S", "/D"], { stdio: "ignore" });
    }
    await sleep(3_000);
    build();
  }
}

export class App {
  log = "";
  readonly url: string;
  private child: ChildProcess;
  private start: () => ChildProcess;

  constructor(mode: AppMode, port: number, databaseUrl: string, env: Record<string, string> = {}) {
    this.url = `http://localhost:${port}`;
    this.start = () => this.spawn(mode, port, databaseUrl, env);
    this.child = this.start();
  }

  private spawn(mode: AppMode, port: number, databaseUrl: string, env: Record<string, string>) {
    const command = mode === "development" ? "dev" : "start";
    const child = spawn(
      process.execPath,
      ["node_modules/next/dist/bin/next", command, "-H", "localhost", "-p", String(port)],
      {
        // A time zone far from UTC: dates must still show the right day.
        env: { ...process.env, DATABASE_URL: databaseUrl, NODE_ENV: mode, TZ: "Pacific/Honolulu", ...env },
        detached: process.platform !== "win32",
      },
    );
    child.stdout?.on("data", (data) => (this.log += data));
    child.stderr?.on("data", (data) => (this.log += data));
    return child;
  }

  async ready() {
    let attempts = 1;
    await waitFor("the app to start", async () => {
      if (this.child.exitCode !== null) {
        // The previous test file's server can still be closing down.
        if (/already running/i.test(this.log) && attempts++ < 4) {
          await sleep(2_000);
          this.log = "";
          this.child = this.start();
          return false;
        }
        throw new Error(`The app stopped. Is "npm run dev" already running?\n${this.log}`);
      }
      return fetch(this.url).then((response) => response.ok, () => false);
    }, 60_000);
  }

  // The lines written by logServerError.
  errorLog(): Record<string, unknown>[] {
    return this.log
      .split("\n")
      .filter((line) => line.includes('{"level":"error"'))
      .map((line) => JSON.parse(line.slice(line.indexOf("{"))));
  }

  stop() {
    stopProcess(this.child);
  }
}

// ---------------------------------------------------------------------------

const BROWSERS = [
  process.env.CHROME_PATH,
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
];

type CdpMessage = {
  id?: number;
  method?: string;
  params?: {
    request?: { url: string };
    exceptionDetails?: { text: string; exception?: { description?: string } };
    type?: string;
    args?: { value?: unknown; description?: string }[];
  };
  result?: unknown;
};

// Controls Edge or Chrome through its built-in debugging connection.
export class Browser {
  requests: string[] = [];
  errors: string[] = []; // what the page said in the console, or threw
  private nextId = 0;
  private waiting = new Map<number, { resolve: (result: unknown) => void; reject: (error: Error) => void }>();

  private constructor(
    private child: ChildProcess,
    private profile: string,
    private socket: WebSocket,
    private port: string,
  ) {
    socket.onmessage = (event) => {
      const message: CdpMessage = JSON.parse(String(event.data));
      if (message.id !== undefined) {
        this.waiting.get(message.id)?.resolve(message.result);
        this.waiting.delete(message.id);
      }
      if (message.method === "Network.requestWillBeSent") {
        this.requests.push(message.params!.request!.url);
      }
      if (message.method === "Runtime.exceptionThrown") {
        const { text, exception } = message.params!.exceptionDetails!;
        this.errors.push(exception?.description ?? text);
      }
      if (message.method === "Runtime.consoleAPICalled" && /^(error|warning)$/.test(message.params!.type!)) {
        this.errors.push(message.params!.args!.map((arg) => arg.value ?? arg.description).join(" "));
      }
    };
    // Without this, a test would wait forever for an answer if the browser crashed.
    socket.onclose = () => {
      for (const { reject } of this.waiting.values()) reject(this.gone());
      this.waiting.clear();
    };
  }

  // Uses the graphics card, if there is one: otherwise there are no transitions between
  // pages. The opening is left out unless asked for: it would cover Home in every test.
  // Puts it in the server's time zone. Elsewhere, the Diary goes on to another month when
  // it's already the first there, or not yet. Returns how to undo that.
  async inUtc(): Promise<() => Promise<unknown>> {
    await this.send("Emulation.setTimezoneOverride", { timezoneId: "UTC" });
    return () => this.send("Emulation.setTimezoneOverride", { timezoneId: "" });
  }

  static async launch({ opening = false } = {}): Promise<Browser> {
    const executable = BROWSERS.find((file) => file && existsSync(file));
    if (!executable) throw new Error("Set CHROME_PATH to the location of Chrome or Edge");
    const profile = mkdtempSync(path.join(tmpdir(), "afterwatch-e2e-"));
    const child = spawn(
      executable,
      ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`,
        "--no-first-run", "--window-size=1000,800", "--enable-gpu", "--ignore-gpu-blocklist", "about:blank"],
      { detached: process.platform !== "win32" },
    );
    let output = "";
    child.stderr?.on("data", (data) => (output += data));
    const port = await waitFor("the browser", () => output.match(/127\.0\.0\.1:(\d+)/)?.[1]);
    const target = await waitFor("a browser tab", async () => {
      // An answer can get lost, e.g. if the computer sleeps meanwhile: then ask again.
      const response = await fetch(`http://127.0.0.1:${port}/json`, { signal: AbortSignal.timeout(3_000) }).catch(() => null);
      if (!response) return undefined;
      const targets = (await response.json()) as { type: string; webSocketDebuggerUrl: string }[];
      return targets.find((item) => item.type === "page");
    });
    const browser = await Browser.connect(child, profile, target.webSocketDebuggerUrl, port);
    if (!opening) await browser.leaveOutOpening();
    return browser;
  }

  private static async connect(child: ChildProcess, profile: string, address: string, port: string) {
    const socket = new WebSocket(address);
    await new Promise((resolve) => (socket.onopen = resolve));
    const browser = new Browser(child, profile, socket, port);
    await browser.send("Page.enable");
    await browser.send("Network.enable");
    await browser.send("Runtime.enable");
    browser.rehearse = await browser.leaveOutRehearsal();
    return browser;
  }

  // Another tab of the same browser, sharing its cookies. Close it with close().
  async newTab(): Promise<Browser> {
    const { targetId } = (await this.send("Target.createTarget", { url: "about:blank" })) as { targetId: string };
    const tab = await Browser.connect(this.child, this.profile, `ws://127.0.0.1:${this.port}/devtools/page/${targetId}`, this.port);
    await tab.leaveOutOpening();
    return tab;
  }

  // While nobody does anything, the app fetches its own pages (see rehearse.ts), which would
  // be counted among the requests of a test. Has it done that again, from the next page on.
  rehearse: () => Promise<unknown> = async () => {};
  private leaveOutRehearsal = () => this.runFirst(`try { localStorage.setItem("televore:rehearsed", navigator.userAgent + " " + Math.floor(Date.now() / 604800000)) } catch {}`);

  private leaveOutOpening = () => this.runFirst(`try { sessionStorage.setItem("televore:opened", "1") } catch {}`);

  async close() {
    await this.send("Page.close").catch(() => {}); // it may close before it answers
    this.socket.close();
  }

  private gone = () => new Error(`The browser or tab is gone (browser exit code: ${this.child.exitCode ?? "still running"})`);

  send(method: string, params: object = {}): Promise<unknown> {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(this.gone());
    const id = ++this.nextId;
    this.socket.send(JSON.stringify({ id, method, params }));
    return new Promise((resolve, reject) => this.waiting.set(id, { resolve, reject }));
  }

  async run<T>(expression: string): Promise<T> {
    const response = (await this.send("Runtime.evaluate", {
      expression,
      returnByValue: true,
    })) as { result: { value: T } };
    return response?.result?.value;
  }

  // Runs a script at the start of every page. Returns a function to undo it.
  async runFirst(source: string): Promise<() => Promise<unknown>> {
    const { identifier } = (await this.send("Page.addScriptToEvaluateOnNewDocument", {
      source,
    })) as { identifier: string };
    return () => this.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
  }

  open = (url: string) => this.send("Page.navigate", { url });
  text = (selector = "body") =>
    this.run<string>(`document.querySelector(${JSON.stringify(selector)})?.innerText ?? ""`);
  count = (selector: string) =>
    this.run<number>(`document.querySelectorAll(${JSON.stringify(selector)}).length`);
  field = () => this.run<string>(`document.querySelector("input[name=q]")?.value`);
  location = () => this.run<string>("location.pathname + location.search");

  waitForText = (text: string, selector = "body", timeoutMs?: number) =>
    waitFor(`"${text}"`, async () => (await this.text(selector))?.includes(text), timeoutMs);

  // Clicks several times at once, as an impatient person might.
  click = (selector: string, times = 1) =>
    this.run(`{
      const target = document.querySelector(${JSON.stringify(selector)});
      for (let i = 0; i < ${times}; i++) target.click();
    }`);

  // Types into the search field, replacing what is there.
  async type(text: string) {
    await this.run(`{ const f = document.querySelector("input[name=q]"); f.focus(); f.select(); }`);
    await this.send("Input.insertText", { text });
  }

  async pressEnter() {
    const key = { key: "Enter", code: "Enter", windowsVirtualKeyCode: 13 };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", text: "\r", ...key });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  }

  // Puts text into a form field as if typed, replacing what is there. In the
  // front tab, like a person: Edge 159 can crash when a script fills in and
  // sends a password form in a tab behind another one.
  async fill(selector: string, text: string) {
    await this.send("Page.bringToFront");
    await this.run(`{ const f = document.querySelector(${JSON.stringify(selector)}); f.focus(); f.select(); }`);
    if (text) await this.send("Input.insertText", { text });
    else await this.press("Backspace", 8);
  }

  focus = (selector: string) => this.run(`document.querySelector(${JSON.stringify(selector)}).focus()`);
  // What has the keyboard focus, described as tag[name] or its text.
  focused = () =>
    this.run<string>(`(() => { const e = document.activeElement;
      return e.name ? \`\${e.tagName.toLowerCase()}[\${e.name}]\` : e.innerText?.trim() ?? e.tagName; })()`);

  async press(key: string, keyCode: number, code = key) {
    await this.send("Input.dispatchKeyEvent", { type: "rawKeyDown", key, code, windowsVirtualKeyCode: keyCode });
    if (key === "Enter") await this.send("Input.dispatchKeyEvent", { type: "char", key, code, text: "\r" });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", key, code, windowsVirtualKeyCode: keyCode });
  }
  pressTab = () => this.press("Tab", 9);

  async pressEscape() {
    const key = { key: "Escape", code: "Escape", windowsVirtualKeyCode: 27 };
    await this.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
    await this.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
  }

  // Pretends to be a screen of this size; call with no size to undo.
  setScreen(size?: { width: number; height: number; phone?: boolean }) {
    if (!size) return this.send("Emulation.clearDeviceMetricsOverride");
    return this.send("Emulation.setDeviceMetricsOverride", {
      width: size.width,
      height: size.height,
      deviceScaleFactor: 1,
      mobile: size.phone ?? false,
    });
  }

  // The element's position on screen, or null if it isn't there.
  box = (selector: string) =>
    this.run<{ top: number; bottom: number; left: number; right: number } | null>(
      `(() => { const b = document.querySelector(${JSON.stringify(selector)})?.getBoundingClientRect();
        return b ? { top: b.top, bottom: b.bottom, left: b.left, right: b.right } : null; })()`,
    );

  // Moves the mouse onto the element, scrolling it into view first, or off
  // the page with no selector.
  async moveMouse(selector?: string) {
    if (selector) {
      await this.run(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({ block: "center" })`);
      await sleep(100);
    }
    const box = selector ? await this.box(selector) : { top: 2, bottom: 2, left: 2, right: 2 };
    if (!box) throw new Error(`Nothing matches ${selector}`);
    const x = box.left + Math.min(40, (box.right - box.left) / 2);
    const y = (box.top + box.bottom) / 2;
    await this.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
  }

  // Waits until React has taken over the element, so it responds to clicks.
  waitForReact = (selector: string) =>
    waitFor(`React on ${selector}`, () =>
      this.run<boolean>(
        // React marks an element while preparing it, and listens to it only once the
        // whole page is taken over. On a busy computer there's time for a click between.
        `(() => {
          const element = document.querySelector(${JSON.stringify(selector)}) ?? {};
          let fiber = element[Object.keys(element).find((key) => key.startsWith("__reactFiber"))];
          while (fiber?.return) fiber = fiber.return;
          return fiber?.stateNode.current.memoizedState.isDehydrated === false;
        })()`,
      ), 60_000);

  async stop() {
    this.socket.close();
    stopProcess(this.child);
    await sleep(500); // the browser needs a moment to let go of its files
    try {
      rmSync(this.profile, { recursive: true, force: true, maxRetries: 5 });
    } catch {
      // A temporary folder; Windows may still be holding a file in it.
    }
  }
}
