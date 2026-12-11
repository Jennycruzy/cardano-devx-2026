// Compare what the court owed the challenger with what the closing transaction paid, and save both.
//   npx vite-node scripts/verify-court-payout.ts <ids.json> <record.json> <closing tx hash> <challenger address>
import { readFileSync, writeFileSync } from "node:fs";
import { requireQuestion } from "@off/questions";
import { findExactPayout, txInfo } from "../src/chain/payout";
import { courtWinnings, feeOn } from "../src/lib/reward";
import { ctx } from "./lib";

const [idsFile, recordFile, hash, challenger] = process.argv.slice(2) as [string, string, string, string];
const KOIOS = "https://preprod.koios.rest/api/v1";
const id = JSON.parse(readFileSync(idsFile, "utf8")).replayQuestion as string;
const { datum } = await requireQuestion(ctx, id);
const { bond, feeBps, feeAddress } = datum.terms;
const reward = datum.question.reward;
const owed = courtWinnings(bond, reward, feeBps);
const fee = feeOn(reward, feeBps);
const [tx] = await txInfo([hash], KOIOS);
const toChallenger = tx!.outputs.filter((o) => o.payment_addr.bech32 === challenger).map((o) => o.value);
const toFeeAddress = tx!.outputs.filter((o) => o.payment_addr.bech32 === feeAddress).map((o) => o.value);
const hit = await findExactPayout(hash, challenger, owed, KOIOS);

const record = JSON.parse(readFileSync(recordFile, "utf8"));
record.court = {
  question: id,
  closingTx: hash,
  terms: { bondLovelace: bond.toString(), rewardLovelace: reward.toString(), feeBps, feeLovelace: fee.toString() },
  expectedToChallengerLovelace: owed.toString(),
  expectedFormula: "2 x bond + reward - fee",
  outputsToChallengerLovelace: toChallenger,
  outputsToFeeAddressLovelace: toFeeAddress,
  matches: hit !== null,
};
writeFileSync(recordFile, JSON.stringify(record, null, 2) + "\n");
console.log(JSON.stringify(record.court, null, 2));
