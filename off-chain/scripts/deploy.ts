// Bring the protocol up on the network the environment names, and save what
// was done to deployments/<network>.json (public chain data only). Run it
// again after an interruption: steps already done are skipped.
//
//   npm run deploy
//
// Needs the same environment as the rest of the package (MNEMONIC, and either
// a local devnet or DEMETER_API_KEY). Optional settings, all with defaults:
//   FEE_ADDRESS, SINK_ADDRESS   where fees and forfeited bonds go (default: the deployer)
//   ANSWER_WINDOW_MS            how long an answer can be challenged (default 600000)
//   COURT_TOKEN_CAP             the court token's whole supply (default 1000000)
//   APPLY_DELAY_MS              the wait before changed terms apply (default 86400000)

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";

import { type BuiltTx, TxBuilder } from "@meshsdk/core";

import { PUBLIC_TIMING, LOCAL_TIMING } from "../src/context.js";
import { courtTokenOf, mintCourtToken } from "../src/court-token.js";
import { deploy, verifyDeployment } from "../src/deploy.js";
import { createWalletFromEnv, loadEnv, resolveNetwork, waitForTx } from "../src/node.js";
import { keyHashOf } from "../src/questions.js";
import { decodeRecord, type DeploymentRecord, encodeRecord } from "../src/record.js";
import { addressOf, deriveScripts, type ProtocolParams, type ProtocolScripts } from "../src/scripts.js";
import { proposalScriptAddress, settingsScriptAddress, stakeScriptAddress, voteScriptAddress } from "@contracts-library/meshjs";
import { serializeRewardAddress } from "@meshsdk/core";

const loaded = loadEnv();
if (!loaded.ok) {
  console.error(`missing configuration: ${loaded.missing.join(", ")}`);
  process.exit(1);
}
const env = loaded.env;
const { wallet, provider } = await createWalletFromEnv(env);
const builder = new TxBuilder({ network: await resolveNetwork(env, provider), provider });
const address = await wallet.getChangeAddress();
const local = env.provider.kind === "yaci";

const file = resolve(import.meta.dirname, "../../deployments", `${env.network}.json`);
const save = (record: DeploymentRecord) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, encodeRecord(record));
};

const COURT = {
  thresholds: { create: 100n, cosign: 50n, accept: 100n, vote: 50n, execute: 150n },
  timings: local
    ? { draftLength: 25_000, votingLength: 12_000, tallyLength: 12_000 }
    : { draftLength: 600_000, votingLength: 180_000, tallyLength: 120_000 },
};

// The parameters are chosen once and then kept: they fix every script address.
let record: DeploymentRecord;
if (existsSync(file)) {
  record = decodeRecord(readFileSync(file, "utf8"));
  console.log(`continuing the deployment in ${file}`);
} else {
  const plain = (await builder.readPayer(wallet)).utxos.filter((u) => Object.keys(u.value).length === 1);
  if (plain.length < 5) {
    throw new Error(`the wallet needs at least 5 outputs holding only ada (it has ${plain.length}): split a larger one first`);
  }
  const cap = BigInt(process.env.COURT_TOKEN_CAP ?? "1000000");
  const [settingsSeed, courtSeed, tokenSeed] = plain.map((u) => ({ txHash: u.txHash, outputIndex: u.outputIndex }));
  const params: ProtocolParams = {
    settingsSeed: settingsSeed!,
    settingsAuthKeyHash: keyHashOf(address),
    settingsApplyDelay: Number(process.env.APPLY_DELAY_MS ?? "86400000"),
    courtSeed: courtSeed!,
    courtToken: courtTokenOf(tokenSeed!, cap),
    courtThresholds: COURT.thresholds,
    courtTimings: COURT.timings,
  };
  record = { network: env.network, params, courtToken: { seed: tokenSeed!, cap }, steps: {}, refs: {} };
  save(record);
}

const submit = async (built: BuiltTx, step: string) => {
  await built.sign();
  await built.submit();
  await waitForTx(provider, built.txHash);
  record.steps[step] = built.txHash;
  save(record);
  console.log(`${step}: ${built.txHash}`);
};

// the court token: its whole supply, made once, held here as the claim pool
const unit = record.params.courtToken.policyId + record.params.courtToken.name;
if ((await provider.fetchAssetAddresses(unit)).length === 0) {
  await submit(await mintCourtToken(builder, wallet, record.courtToken.seed, record.courtToken.cap), "mint-court-token");
}

const feeAddress = process.env.FEE_ADDRESS ?? address;
const sinkAddress = process.env.SINK_ADDRESS ?? address;
const timing = local ? LOCAL_TIMING : PUBLIC_TIMING;
const deployment = await deploy({
  builder,
  fetcher: provider,
  networkId: env.networkId,
  timing,
  params: record.params,
  previous: { steps: record.steps, refs: record.refs },
  payer: wallet,
  terms: (scripts: ProtocolScripts) => ({
    answerWindow: Number(process.env.ANSWER_WINDOW_MS ?? "600000"),
    bond: 5_000_000n,
    feeBps: 200,
    feeAddress,
    effectYes: scripts.effects.yes.hash,
    effectNo: scripts.effects.no.hash,
    effectVoid: scripts.effects.void.hash,
    maxCourt: COURT.timings.draftLength + COURT.timings.votingLength + COURT.timings.tallyLength + 60_000,
    sinkAddress,
    maxBetPerBondBps: 5_000,
    recordAda: 6_000_000n,
  }),
  send: submit,
});
record = { ...record, steps: deployment.steps, refs: deployment.refs };
save(record);

await verifyDeployment(record.params, provider, env.networkId);

const all = deriveScripts(record.params);
const at = (hash: string, address: string) => ({ hash, address });
record.scripts = {
  gate: at(all.gate.hash, serializeRewardAddress(all.gate.hash, true, env.networkId)),
  courtSettings: at(all.courtSettings.hash, settingsScriptAddress(all.courtSettings, env.networkId)),
  stake: at(all.stake.hash, stakeScriptAddress(all.stake, env.networkId)),
  proposal: at(all.proposal.hash, proposalScriptAddress(all.proposal, env.networkId)),
  vote: at(all.vote.hash, voteScriptAddress(all.vote, env.networkId)),
  settings: at(all.settings.hash, settingsScriptAddress(all.settings, env.networkId)),
  answer: at(all.answer.hash, addressOf(all.answer, env.networkId)),
  effectYes: at(all.effects.yes.hash, serializeRewardAddress(all.effects.yes.hash, true, env.networkId)),
  effectNo: at(all.effects.no.hash, serializeRewardAddress(all.effects.no.hash, true, env.networkId)),
  effectVoid: at(all.effects.void.hash, serializeRewardAddress(all.effects.void.hash, true, env.networkId)),
};
save(record);
console.log(`deployed and verified: ${file}`);
