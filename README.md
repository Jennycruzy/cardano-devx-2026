# Standing Answer

**Bet on a fact. Nobody holds the answer key.**

[![test](https://github.com/Jennycruzy/cardano-devx-2026/actions/workflows/test.yml/badge.svg)](https://github.com/Jennycruzy/cardano-devx-2026/actions/workflows/test.yml)

Two people bet ADA on a public fact. Whoever is wrong pays, and no single key decides who was right. The answer is posted with a bond, anyone can challenge it inside a time window, and a vote of the ContractsLibrary DAO settles a challenge. The bet reads the final answer and pays out by itself.

## The problem

Every betting market has to answer one question: who says what happened? If one key publishes the result, whoever holds that key decides who gets paid.

Cardano's betting market has been through this. [DefiLlama records](https://defillama.com/hacks) that Bodega Market lost $3,600 on 14 August 2026, classed as oracle manipulation, with the root cause not disclosed. We do not claim to know how that attack worked. We built the part that was missing from the picture: a result that anyone can challenge, where the person who fakes it loses their bond.

A moment from the app: Ama and Kofi disagree about whether ADA will close above a price at 18:00 UTC on Friday, according to one named source. Ama backs YES with 10 ADA and Kofi takes NO. At 18:00 a bot posts "NO" with a 5 ADA bond. The source says YES. Ama locks an equal bond and challenges; the vote goes her way; the bot's bond goes to her, and the bet pays the right side. Nobody had to trust the bot, the app, or us.

## Links

- Live app (Cardano preprod, no wallet extension needed): https://bet.38-49-216-59.sslip.io/
- Replay a faked result: https://bet.38-49-216-59.sslip.io/app/replay
- Live board kept by the keeper: https://bet.38-49-216-59.sslip.io/app
- CI (build, every test, and the devnet end-to-end run): [test workflow](https://github.com/Jennycruzy/cardano-devx-2026/actions/workflows/test.yml)
- Protocol documents: [`spec/`](spec/README.md). Attack, fix and test table: [`SECURITY.md`](SECURITY.md)

## Judges: start here

| Path | What you do | Time | Wallet needed? |
|---|---|---|---|
| Place a bet | Open [/app/start](https://bet.38-49-216-59.sslip.io/app/start). The page makes a test wallet in your browser and the faucet fills it with test ADA. Then take an open bet on [/app/bets](https://bet.38-49-216-59.sslip.io/app/bets), or ask your own question on [/app/ask](https://bet.38-49-216-59.sslip.io/app/ask). | 2 to 3 minutes | No extension, no sign-up. The burner wallet is created for you. |
| Watch the keeper's board | Open [/app](https://bet.38-49-216-59.sslip.io/app). Questions are asked, answered and settled on a schedule by the keeper and its demo bots. Every card links to its transactions. | 1 minute | No |
| Replay a faked result | Open [/app/replay](https://bet.38-49-216-59.sslip.io/app/replay). A labelled demo bot has posted a wrong answer on purpose. Challenge it, vote, and watch the court overturn it and the bond change hands. A simulation of the one-key path sits beside it. | The court itself takes about 15 minutes (10 minute draft, 3 minutes of voting, 2 minutes of counting). Or read the recorded run in the table below | Burner wallet to take part; none to watch |
| Read a recorded run | Open any transaction in "Check it yourself" below. | 2 minutes | No |
| Run the tests | `just test-on-chain` runs 2,635 Aiken checks. Full steps in "Run it". | About 3 minutes | No |

