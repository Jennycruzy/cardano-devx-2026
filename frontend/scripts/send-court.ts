// Send court tokens from the deployer (which holds the supply) to the faucet wallet.
//   WALLETS_FILE=<json> npx vite-node scripts/send-court.ts [amount]
import { output } from "@meshsdk/core";
import { courtTokenUnit } from "@off/dao";
import { ctx, protocol, send, wallet } from "./lib";

const amount = BigInt(process.argv[2] ?? "50000");
const from = await wallet("deployer");
const to = await wallet("keeper");
const unit = courtTokenUnit(ctx);
const built = await protocol.ctx.builder.build(
  [output({ address: await to.getChangeAddress(), value: { lovelace: 5_000_000n, [unit]: amount } })],
  { payer: from },
);
await send(built, "court-to-faucet");
