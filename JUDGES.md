# A 10-minute review path

Standing Answer is a bet whose result nobody holds the key to. The answer to a bet's question is posted with a bond, anyone can challenge it inside a time window, and a vote of the ContractsLibrary DAO settles a challenge. The bet reads the final answer and pays out by itself.

Everything runs on Cardano preprod. All four steps below can be done without installing anything except, for step 3, the build tools.

## Step 1. Use the live app (4 minutes)

App: <https://bet.38-49-216-59.sslip.io/>

1. Open [/app/start](https://bet.38-49-216-59.sslip.io/app/start). The page makes a test wallet in your browser (a recovery phrase kept in that browser, test ADA only) and the faucet fills it with test ADA and court stake. No extension, no sign-up.
2. Open a question on the [board](https://bet.38-49-216-59.sslip.io/app) and take the small standing offer the question bot keeps open on it (2 ADA), or offer your own; [/app/bets](https://bet.38-49-216-59.sslip.io/app/bets) lists your own bets. Each step shows its transaction. The largest bet on a question is half its bond, and offers close ten minutes before the question's event time.
3. Open [/app/replay](https://bet.38-49-216-59.sslip.io/app/replay). A labelled demo bot posts a wrong answer on purpose, and a new one every six minutes, so one is usually open to challenge. Make a test wallet, get test ADA, and press Lock court stake once (it makes both positions you need). Challenge it: you lock an equal bond and the same transaction opens a court poll. Challenges stop 90 seconds before the 10 minute window shuts, so a late one still reaches a block; if the one on screen is too close to its end, the page says when the next one comes. Then vote for the answer the source supports. The court itself takes about 15 minutes (10 minute draft, 3 minute vote, 2 minute count), so you can start it, read steps 2 to 4 below, and come back. The keeper closes the vote and counts it as each stage ends and retries until the window closes; if you want to do it yourself, "Close the vote" and "Count the votes" are buttons anyone can press. The bond then moves to the side the court backed.
4. Open [/app/how](https://bet.38-49-216-59.sslip.io/app/how). The "Who holds the court" panel lists who holds the test court token, read live from the chain. Of the 1,000,000 test tokens, 939,300 are locked forever (in [c986085f4b](https://preprod.cardanoscan.io/transaction/c986085f4b88ccc0f1399e38d35ca3597fd5a05f6f5712d893c1296c5bb6d915) and [c765a4fe52](https://preprod.cardanoscan.io/transaction/c765a4fe5276f3fb6d0de7df1e52966a061dd761aa91ba36afe15378a6435732)) and can never vote. Only staked token votes. The operator stakes 9,000 on each of three juror keys, each in one stake position that votes its whole 9,000 in every court by what that juror's own sources show (27,000 from the jurors in each court), so no one key holds more than 28.12% of the weight; the faucet gives out at most 1,500 a day, so a crowd of new wallets can not outvote them within a day. The panel shows the weight per key, with a link to each. A real deployment would use a token its own community holds. The page and [CLAIMS.md](CLAIMS.md) say so.

The board at [/app](https://bet.38-49-216-59.sslip.io/app) is kept by the keeper and its demo bots; every card links to its transactions.

## Step 2. Open the transactions (3 minutes)

A faked answer, challenged and overturned by the court (record: [`deployments/preprod-court-after-update.json`](deployments/preprod-court-after-update.json)). The wrong answer is the labelled demo kind.

| What it shows | Transaction |
|---|---|
| A wrong answer (NO) is posted with a bond | [57e34139c2...](https://preprod.cardanoscan.io/transaction/57e34139c213fe10e087798cd426c3659ab5b3cbaa09b3068dc78bc27855e475) |
| Challenge: second bond locked and a court poll opened in the same transaction | [8f1250ad61...](https://preprod.cardanoscan.io/transaction/8f1250ad61d81cfba43fe974850c7846c200a484d0fe3f5dac4b22699b0723f8) |
| Votes counted | [668e6b9af7...](https://preprod.cardanoscan.io/transaction/668e6b9af7399cfb0a028107205972daedbdbe39f1fb75df54ea77ff2ada198d) |
| The court's result settles the question and pays the challenger | [dd22fd468a...](https://preprod.cardanoscan.io/transaction/dd22fd468a86193fa681f05da14ee556841a3e4e64a0deb96a591b03824e3679) |

A bet on an unchallenged question, from offer to payout (record: [`deployments/preprod-bet-update-run.json`](deployments/preprod-bet-update-run.json)).

| What it shows | Transaction |
|---|---|
| Maker offers a bet before the event time | [c59a793902...](https://preprod.cardanoscan.io/transaction/c59a79390256a27a62b2749611615eef0cb99f663ea48cebf3cfb8ca2fac2a47) |
| Taker matches it | [a2f4d1c3c5...](https://preprod.cardanoscan.io/transaction/a2f4d1c3c5f44d688ad5c3aa0c8c1292c49d3377851d5d4934d56b011b04e602) |
| Nobody challenged: the answer becomes final | [d42bb81616...](https://preprod.cardanoscan.io/transaction/d42bb816166f6f2224d8a55daa0d0ae0f5bd0826072d1174749c492ce6b023cb) |
| The bet reads the final answer and pays the winner | [b569099b1c...](https://preprod.cardanoscan.io/transaction/b569099b1cb48bb23c0712260221d46dfcf0b8cfdea4dfc7190e45f114825d67) |

The court token and where it came from (record: [`deployments/preprod.json`](deployments/preprod.json)).

| What it shows | Transaction |
|---|---|
| The whole test court token supply minted once, under a policy that never burns | [6cbcd375d0...](https://preprod.cardanoscan.io/transaction/6cbcd375d05c6c4db371cf894c1a211b6d6245beb607a9e93ac1c5fcb38fdada) |
| The three effect credentials registered, so the court's winner can be paid | [ce387c2ee7...](https://preprod.cardanoscan.io/transaction/ce387c2ee7acd9f115e3df0c4541f73a40c2680c5ad4155f4635af304a1f1c69) |

The payout amounts checked against the terms to the lovelace are in the README table "Payouts checked against the terms". The full list of recorded runs is in the README under "Check it yourself". Cardanoscan may refuse scripted requests; it opens in a browser. All of these transaction hashes were also read from the chain through Koios on 11 December 2026.

## Step 3. Run it (3 minutes, or longer for the first build)

Needs Aiken 1.1.24 and Node 22. The devnet part of `just test` also needs Yaci DevKit and Java 21 and runs in CI.

```bash
just build              # Aiken build, off-chain library, frontend
just test-on-chain      # Aiken checks, zero warnings
just test-off-chain     # builders and validators together on a simulated chain
just test               # everything, including the Yaci devnet end-to-end run
```

The [CI workflow](https://github.com/Jennycruzy/standing-answer/actions/workflows/test.yml) runs `just build` and `just test`, including the devnet scenarios.

## Step 4. Where to read

| If you want | Read |
|---|---|
| What each claim rests on, and how to check it | [CLAIMS.md](CLAIMS.md) |
| Every attack we tried and the test that pins its fix | [SECURITY.md](SECURITY.md) |
| The protocol | [spec/answer.md](spec/answer.md), [spec/bet.md](spec/bet.md), [spec/authority.md](spec/authority.md) |
| The validators | [on-chain/validators/](on-chain/validators/) and [on-chain/lib/standing_answer/](on-chain/lib/standing_answer/) |
| How we use the ContractsLibrary | README, "What we use from ContractsLibrary" |
| What was hard with cardano-init, the library, Yaci, Koios and Mesh | [FEEDBACK.md](FEEDBACK.md) |
| What the starter gave us and what we built | README, "Built during the hackathon and taken from the starter" |
