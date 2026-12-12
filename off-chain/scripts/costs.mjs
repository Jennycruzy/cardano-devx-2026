// What each action costs, read from the transactions recorded under
// deployments/. For every recorded transaction it asks Koios for the size, the
// fee and the execution units of each script, and prints a markdown table.
//
//   node scripts/costs.mjs            # table to stdout
//   node scripts/costs.mjs --json     # the raw numbers
//
// KOIOS_TOKEN (optional) lifts Koios's daily limit. It is read from the
// environment and never printed.

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (f) => JSON.parse(readFileSync(join(root, "deployments", f), "utf8"));

const net = read("preprod.json");
const consumers = read("preprod-consumers.json");
const court = read("preprod-court-after-update.json");
const bet = read("preprod-bet-update-run.json");

// the script hashes that appear in these transactions, by name
const names = new Map(
  Object.entries(net.scripts).map(([name, s]) => [s.hash, name]),
);
names.set(consumers.protection.hash, "protection");
for (const [outcome, hash] of Object.entries(consumers.authority)) names.set(hash, `authority (${outcome})`);

// [action, transaction hash]
const actions = [
  ["Ask", court.steps.ask],
  ["Answer", court.steps["answer-wrong"]],
  ["FinaliseUnchallenged", bet.steps["finalise-unchallenged"]],
  ["Dispute (opens the poll)", court.steps.dispute],
  ["Court: accept draft", court.steps["accept-draft"]],
  ["Court: vote", court.steps["vote-yes"]],
  ["Court: end voting", court.steps["end-voting"]],
  ["Court: tally", court.steps.tally],
  ["FinaliseByCourt", court.steps["finalise-by-court"]],
  ["Bet: offer", bet.steps["bet-offer"]],
  ["Bet: take", bet.steps["bet-take"]],
  ["Bet: settle", bet.steps["bet-settle"]],
  ["Protection: lock", consumers.steps["lock-protection-yes"]],
  ["Protection: settle", consumers.steps["settle-protection-yes"]],
  ["Authority: register", consumers.steps["register-authority"]],
  ["Vesting: claim by answer", consumers.steps["claim-vesting"]],
];

const headers = { "content-type": "application/json" };
if (process.env.KOIOS_TOKEN) headers.authorization = `Bearer ${process.env.KOIOS_TOKEN}`;
const res = await fetch("https://preprod.koios.rest/api/v1/tx_info", {
  method: "POST",
  headers,
  body: JSON.stringify({
    _tx_hashes: actions.map((a) => a[1]),
    _scripts: true,
    _inputs: false,
    _assets: false,
    _withdrawals: false,
    _certs: false,
    _metadata: false,
    _bytecode: false,
  }),
});
if (!res.ok) throw new Error(`Koios answered ${res.status}`);
const infos = new Map((await res.json()).map((t) => [t.tx_hash, t]));

const rows = actions.map(([action, hash]) => {
  const t = infos.get(hash);
  if (!t) throw new Error(`Koios does not know ${hash}`);
  const scripts = (t.plutus_contracts ?? []).map((c) => ({
    script: names.get(c.script_hash) ?? c.script_hash.slice(0, 8),
    bytes: c.size,
    purpose: c.input.redeemer.purpose,
    mem: Number(c.input.redeemer.unit.mem),
    steps: Number(c.input.redeemer.unit.steps),
  }));
  return {
    action,
    hash,
    size: t.tx_size,
    fee: Number(t.fee),
    mem: scripts.reduce((n, s) => n + s.mem, 0),
    steps: scripts.reduce((n, s) => n + s.steps, 0),
    scripts,
  };
});

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(rows, null, 2));
} else {
  const MAX = { size: 16384, mem: 14_000_000, steps: 10_000_000_000 };
  const pct = (n, max) => `${((100 * n) / max).toFixed(1)}%`;
  console.log("| Action | Tx size (bytes) | Fee (ada) | Memory | Steps | Of the tx limit (mem / steps) |");
  console.log("|---|---|---|---|---|---|");
  for (const r of rows) {
    console.log(
      `| ${r.action} | ${r.size} | ${(r.fee / 1e6).toFixed(3)} | ${r.mem.toLocaleString("en-US")} | ${r.steps.toLocaleString("en-US")} | ${pct(r.mem, MAX.mem)} / ${pct(r.steps, MAX.steps)} |`,
    );
  }
}
