// Walks the app in a real browser on preprod, signing every flow for real with
// the in-browser test wallets, and records the transaction hashes.
//
//   BASE=http://127.0.0.1:8081 IDS=ids.json RECORD=../deployments/preprod-ui-run.json \
//   SHOTS=./shots PROFILES=./profiles node e2e/ui-run.mjs <phase>
//
// Phases are separate so a run can be resumed: each user keeps a browser
// profile (and so a wallet) between phases.

import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { chromium } from "playwright-core";

const BASE = process.env.BASE ?? "http://127.0.0.1:8081";
const ids = JSON.parse(readFileSync(process.env.IDS, "utf8"));
const RECORD = process.env.RECORD;
const SHOTS = process.env.SHOTS;
const PROFILES = process.env.PROFILES;
mkdirSync(SHOTS, { recursive: true });
const phase = process.argv[2];

const problems = [];
async function open(user) {
  const ctx = await chromium.launchPersistentContext(`${PROFILES}/${user}`, {
    executablePath: "/usr/bin/google-chrome", headless: true, args: ["--no-sandbox"], viewport: { width: 1200, height: 1000 },
  });
  const page = ctx.pages()[0] ?? (await ctx.newPage());
  page.on("response", async (r) => { if (r.status() >= 400) problems.push(`${user} ${r.status()} ${r.url().slice(0, 90)} ${(await r.text().catch(() => "")).slice(0, 700)}`); });
  page.on("pageerror", (e) => problems.push(`${user} pageerror: ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") problems.push(`${user} console: ${m.text().slice(0, 300)}`); });
  return { ctx, page, user };
}
const shot = (u, name) => u.page.screenshot({ path: `${SHOTS}/${u.user}-${name}.png`, fullPage: true });
const say = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

/** Click a button, then wait for its success toast (or fail with the error toast). */
async function act(u, name, ok, timeout = 300_000) {
  const page = u.page;
  const btn = page.getByRole("button", { name }).first();
  await btn.waitFor({ timeout: 60_000 });
  say(u.user, "click", name);
  await btn.click();
  const good = page.locator(".toast:not(.err)", { hasText: ok }).first();
  const bad = page.locator(".toast.err").first();
  await Promise.race([
    good.waitFor({ timeout }),
    bad.waitFor({ timeout }).then(async () => { throw new Error(`${name} failed: ${await bad.innerText()}`); }),
  ]);
  say(u.user, "done", name);
}

function record(u) {
  return u.page.evaluate(() => localStorage.getItem("tx-log")).then((raw) => {
    const log = JSON.parse(raw ?? "[]");
    const rec = JSON.parse(readFileSync(RECORD, "utf8"));
    rec.ui = rec.ui ?? {};
    rec.ui[u.user] = log.slice().reverse().map((t) => ({ step: t.label, tx: t.hash }));
    writeFileSync(RECORD, JSON.stringify(rec, null, 2) + "\n");
  });
}

async function wallet(u) {
  await u.page.goto(`${BASE}/app/start`);
  const have = await u.page.evaluate(() => localStorage.getItem("burner-wallet-words"));
  if (!have) await act(u, "Make my wallet", /./, 30_000).catch(() => undefined);
  await u.page.waitForSelector("text=Get test ADA", { timeout: 60_000 }).catch(() => undefined);
  const funded = await u.page.getByText(/You have .* ADA/).waitFor({ timeout: 25_000 }).then(() => 1, () => 0);
  if (!funded) {
    await u.page.getByRole("button", { name: "Get test ADA" }).first().click();
    await u.page.getByText(/You have .* ADA/).waitFor({ timeout: 300_000 });
  }
  say(u.user, "wallet funded");
  await shot(u, "1-funded");
}

const waitUntil = async (u, ms, why) => { say("waiting", Math.round(ms / 1000), "s for", why); await u.page.waitForTimeout(Math.max(0, ms)); };

const phases = {
  // user A: wallet, faucet, challenge the demo bot's wrong answer, bet YES
  async p1() {
    const a = await open("alice");
    await wallet(a);
    await a.page.goto(`${BASE}/app/replay`);
    await a.page.waitForSelector("text=Challenge this answer", { timeout: 180_000 });
    await shot(a, "2-replay-before");
    // the court stake shows up once the wallet's balances have loaded
    const lock = a.page.getByRole("button", { name: "Lock court stake" }).first();
    await lock.waitFor({ timeout: 25_000 }).catch(() => undefined);
    if (await lock.count()) await act(a, "Lock court stake", "Court stake locked", 400_000);
    await a.page.waitForFunction(() => [...document.querySelectorAll("button")].some((b) => /Challenge this answer/.test(b.textContent) && !b.disabled), null, { timeout: 120_000 });
    await act(a, "Challenge this answer", "Challenged", 500_000);
    await shot(a, "3-replay-challenged");
    await a.page.goto(`${BASE}/app/q/${ids.betQuestion}`);
    await a.page.locator("#stake").fill("2");
    await act(a, "Bet YES", "Offer placed for YES", 300_000);
    await shot(a, "4-bet-offered");
    await record(a);
    await a.ctx.close();
  },
  // user A: only the bet
  async p1b() {
    const a = await open("alice");
    await a.page.goto(`${BASE}/app/q/${ids.betQuestion}`);
    await a.page.locator("#stake").fill("2");
    await act(a, "Bet YES", "Offer placed for YES", 300_000);
    await shot(a, "4-bet-offered");
    await record(a);
    await a.ctx.close();
  },
  // user B: wallet, faucet, take the other side
  async p2() {
    const b = await open("bob");
    await wallet(b);
    await b.page.goto(`${BASE}/app/q/${ids.betQuestion}`);
    await b.page.waitForSelector("text=Take NO", { timeout: 120_000 });
    for (let i = 0; i < 60; i++) {
      if (await b.page.getByRole("button", { name: "Take NO" }).first().isEnabled()) break;
      await b.page.waitForTimeout(10_000);
    }
    await act(b, "Take NO", "You took NO", 300_000);
    await shot(b, "2-bet-taken");
    await record(b);
    await b.ctx.close();
  },
  // user A: vote NO in the court
  async p3() {
    const a = await open("alice");
    await a.page.goto(`${BASE}/app/q/${ids.replayQuestion}`);
    await a.page.waitForSelector("button:has-text('Vote NO')", { timeout: 120_000 });
    await act(a, "Vote NO", "Voted NO", 300_000);
    await shot(a, "5-voted");
    await record(a);
    await a.ctx.close();
  },
  // anyone: run the next steps until the court has settled
  async p4() {
    const a = await open("alice");
    const url = `${BASE}/app/q/${ids.replayQuestion}`;
    await a.page.goto(url);
    for (let i = 0; i < 80; i++) {
      await a.page.reload();
      await a.page.waitForTimeout(8000);
      if (await a.page.getByText("Result:").count()) break;
      const next = a.page.locator("h3:has-text('Next step') ~ button").first();
      if (await next.count() && (await next.isEnabled())) {
        const label = (await next.innerText()).trim();
        await act(a, label, "Done", 400_000).catch((e) => say("next step not ready:", e.message.slice(0, 160)));
      } else await a.page.waitForTimeout(15_000);
    }
    await shot(a, "6-court-settled");
    await record(a);
    await a.ctx.close();
  },
  // the bet question: pay out the unchallenged answer, then collect
  async p5() {
    const a = await open("alice");
    const url = `${BASE}/app/q/${ids.betQuestion}`;
    for (let i = 0; i < 100; i++) {
      await a.page.goto(url);
      await a.page.waitForTimeout(6000);
      if (await a.page.getByText("Result:").count()) break;
      const next = a.page.locator("h3:has-text('Next step') ~ button").first();
      if (await next.count() && (await next.isEnabled())) { await act(a, "Pay out the unchallenged answer", "Done", 400_000); break; }
      await a.page.waitForTimeout(20_000);
    }
    await a.page.goto(url);
    await a.page.waitForSelector("text=Result:", { timeout: 120_000 });
    await shot(a, "7-bet-question-final");
    await a.page.goto(`${BASE}/app/bets`);
    await a.page.waitForSelector("text=You won, text=You lost", { timeout: 120_000 }).catch(() => undefined);
    await shot(a, "8-my-bets");
    const settle = a.page.getByRole("button", { name: /Collect winnings|Settle|Refund/ }).first();
    if (await settle.count()) await act(a, /Collect winnings|Settle|Refund/, /Paid out|Refunded/, 300_000);
    await shot(a, "9-settled");
    await record(a);
    await a.ctx.close();
  },
  // a fresh pair: erin bets YES and frank takes NO on the second bet question
  async e1() {
    const a = await open("erin");
    await wallet(a);
    await a.page.goto(`${BASE}/app/q/${ids.betQuestion2}`);
    await a.page.locator("#stake").fill("2");
    await act(a, "Bet YES", "Offer placed for YES", 300_000);
    await shot(a, "e-bet-offered");
    await record(a);
    await a.ctx.close();
  },
  async e2() {
    const b = await open("frank");
    await wallet(b);
    await b.page.goto(`${BASE}/app/q/${ids.betQuestion2}`);
    await b.page.waitForSelector("text=Take NO", { timeout: 120_000 });
    for (let i = 0; i < 60; i++) {
      if (await b.page.getByRole("button", { name: "Take NO" }).first().isEnabled()) break;
      await b.page.waitForTimeout(10_000);
    }
    await act(b, "Take NO", "You took NO", 300_000);
    await shot(b, "f-bet-taken");
    await record(b);
    await b.ctx.close();
  },
  // after the answer is final, the winner collects, or finds the keeper already paid
  async e3() {
    const a = await open("erin");
    if (process.env.LS_FROM) {
      // the same wallet on another site address: its saved keys are copied over once
      await a.page.goto(`${BASE}/favicon.svg`);
      const saved = JSON.parse(readFileSync(process.env.LS_FROM, "utf8"));
      await a.page.evaluate((kv) => { for (const [k, v] of Object.entries(kv)) if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, saved);
    }
    for (let i = 0; i < 120; i++) {
      await a.page.goto(`${BASE}/app/bets`);
      await a.page.waitForTimeout(8000);
      if (await a.page.getByRole("button", { name: /Collect winnings|Settle/ }).count()) {
        await shot(a, "e-before-collect");
        await act(a, /Collect winnings|Settle/, /Paid out|Already paid out/, 300_000);
        break;
      }
      if (await a.page.getByRole("heading", { name: "Paid out" }).count()) break;
      await a.page.waitForTimeout(15_000);
    }
    await a.page.goto(`${BASE}/app/bets`);
    await a.page.getByRole("heading", { name: "Paid out" }).waitFor({ timeout: 120_000 });
    say("erin sees", (await a.page.locator("h2:has-text('Paid out') + .panel").innerText()).replace(/\s+/g, " "));
    await shot(a, "e-paid-out");
    await record(a);
    await a.ctx.close();
  },
  // the hosted site: pages load without errors and a fresh wallet is funded by the faucet
  async hosted() {
    const d = await open("dave");
    for (const [path, name] of [["", "home"], ["/app", "board"], ["/app/replay", "replay"], ["/app/how", "how"]]) {
      await d.page.goto(`${BASE}${path}`);
      await d.page.waitForTimeout(12_000);
      await shot(d, `h-${name}`);
    }
    await wallet(d);
    await d.page.goto(`${BASE}/app`);
    await d.page.waitForTimeout(15_000);
    await shot(d, "h-board-with-wallet");
    await record(d);
    await d.ctx.close();
  },
  // write a user's transactions into the record again
  async rerecord() {
    for (const name of ["alice", "bob", "carol"]) {
      const u = await open(name);
      await u.page.goto(`${BASE}/app/bets`);
      await record(u);
      await u.ctx.close();
    }
  },
  // user C: ask a question through the form
  async p6() {
    const c = await open("carol");
    await wallet(c);
    await c.page.goto(`${BASE}/app/ask`);
    await c.page.getByRole("button", { name: "ADA price" }).click();
    await c.page.waitForTimeout(1500);
    await shot(c, "2-ask-form");
    await c.page.getByRole("button", { name: /^Ask for/ }).click();
    await c.page.waitForURL(/\/app\/q\//, { timeout: 400_000 });
    say("asked", c.page.url());
    await c.page.waitForSelector("text=Asked", { timeout: 120_000 });
    await shot(c, "3-asked");
    await record(c);
    await c.ctx.close();
  },
};

try {
  await phases[phase]();
  say("phase", phase, "ok");
} catch (e) {
  say("phase", phase, "FAILED:", e.message);
  for (const f of [0]) void f;
  process.exitCode = 1;
}
if (problems.length) console.log("browser problems:\n" + [...new Set(problems)].join("\n"));
