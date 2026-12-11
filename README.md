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

## Check it yourself

Every hash below comes from the records in [`deployments/`](deployments/). Each opens on Cardanoscan (preprod).

**An unchallenged question, with a bet on it** ([`preprod-smoke.json`](deployments/preprod-smoke.json))

| Step | Transaction |
|---|---|
| Ask the question (reward locked) | [`5bf48ff639…23f373`](https://preprod.cardanoscan.io/transaction/5bf48ff6398f3111c73ba380bb8309a8ebb5f5f82265467643532a1d5623f373) |
| Maker offers a bet | [`01a370c075…e8fa0e`](https://preprod.cardanoscan.io/transaction/01a370c075c52f08848bb70d9d0dc6fd611c2e0c21e3e812f604894531e8fa0e) |
| Taker matches the bet | [`d5625decbb…5b3c3b`](https://preprod.cardanoscan.io/transaction/d5625decbbfb62c8ee10dc79babe06e7eba6887947568c3270bfe6ec625b3c3b) |
| Answer with a bond | [`49e7d4350e…da254a`](https://preprod.cardanoscan.io/transaction/49e7d4350ea753e02a6dbc01ff781886ab6ef15c842a1810adc52bbb19da254a) |
| Nobody challenged: the answer becomes final | [`38a4d21e8c…705a1c`](https://preprod.cardanoscan.io/transaction/38a4d21e8cb7a9c5a9ee783474c37dffab9d329e00803556d910fe5156705a1c) |
| Bet paid out from the final answer | [`399f2341a7…2227e9`](https://preprod.cardanoscan.io/transaction/399f2341a759bc4e202afa604b864810b8916759acb22c2851202ed16d2227e9) |

**A wrong answer, challenged and overturned by the court** ([`preprod-court.json`](deployments/preprod-court.json))

| Step | Transaction |
|---|---|
| Ask the question | [`ef105025c6…cc590c`](https://preprod.cardanoscan.io/transaction/ef105025c6a95f4c26b8bffffbcb254d4c9704e98a1a0842a92beaf09fcc590c) |
| A wrong answer is posted with a bond | [`db95b5cf9c…d3eff2`](https://preprod.cardanoscan.io/transaction/db95b5cf9c0013f82947d31ef7c6ca624dcac5ed12d8b9adad2ecbcf24d3eff2) |
| Court stake locked (position 1) | [`9109ac0889…6d902b`](https://preprod.cardanoscan.io/transaction/9109ac0889a806c0243a4927b8178011a32bb507cd1ee8014611b004056d902b) |
| Court stake locked (position 2) | [`fc7261afee…30f239`](https://preprod.cardanoscan.io/transaction/fc7261afeec320acfc460a0ab21c0204c6f69278f895896e8bee2c11b530f239) |
| Challenge: second bond locked, court poll opened | [`83f5cfce93…883376`](https://preprod.cardanoscan.io/transaction/83f5cfce9361ec1ea9927a8c0400ccef1ff4c4f2edd667193099858616883376) |
| Poll moves from draft to voting | [`6a3b52b6cc…e03b85`](https://preprod.cardanoscan.io/transaction/6a3b52b6cc445b735c2bf29386244885c05b7419ff3451c21c181eda3ae03b85) |
| Vote NO | [`0072a53f95…c8fc94`](https://preprod.cardanoscan.io/transaction/0072a53f95216f600b6973b1fac3105bb0793772f4dec054a9979261ccc8fc94) |
| Voting closed | [`76ad7447af…9265a7`](https://preprod.cardanoscan.io/transaction/76ad7447af7dbec70dc276fa0a0b8242e897538440c62ed2233105f7229265a7) |
| Votes counted | [`b09cbcd967…de0634`](https://preprod.cardanoscan.io/transaction/b09cbcd9674bf775cb798ad51abaf8884083f6b60ffc3f73dd5322b15ade0634) |
| Court verdict settles the question and pays the challenger | [`476f2bd248…d2b782`](https://preprod.cardanoscan.io/transaction/476f2bd2489ae247d7b5d8bca74d9d0381336a4b80c27119f197a9840dd2b782) |

**Walk-through of the hosted app with six separate browser wallets** ([`preprod-ui-run.json`](deployments/preprod-ui-run.json)). Questions and bot answers used in the walk-through:

| Step | Transaction |
|---|---|
| Question for a bet walk-through | [`7e148dda56…f520bd`](https://preprod.cardanoscan.io/transaction/7e148dda5620e934f55ac2f3dfaf975398e1638a3aec3a27fc2b5da420f520bd) |
| Replay question asked | [`c782613d82…19ffea`](https://preprod.cardanoscan.io/transaction/c782613d82cb13d15a992f88cb4aff947a226ff117cadc884061f7e32a19ffea) |
| Demo bot posts a wrong answer (labelled) | [`b9c60397a3…eebe77`](https://preprod.cardanoscan.io/transaction/b9c60397a3fab212508639378df6c180e00a39d19d1835e2c04a4b1037eebe77) |
| Second replay question asked | [`0e8a8c984b…08a6fe`](https://preprod.cardanoscan.io/transaction/0e8a8c984b2f2e705574fc3fc386d33ec23fb299cce868936a4b8cbb0208a6fe) |
| Demo bot posts a second wrong answer | [`6d40251990…ed7ff3`](https://preprod.cardanoscan.io/transaction/6d40251990cb33342b97d3d9feb8246b404da9742a6be7dda8dbf9a550ed7ff3) |
| Demo bot posts a right answer | [`ea0503af7d…3b9da3`](https://preprod.cardanoscan.io/transaction/ea0503af7d599671483071ca222d412a9fe1872fcab0c29ba4a813f45f3b9da3) |
| Second bet question asked | [`aaab6326a2…0d0ef1`](https://preprod.cardanoscan.io/transaction/aaab6326a2c10ce84f593785bee9dedd2ac33639b7a7ad51111fd9fee30d0ef1) |
| Demo bot posts a right answer on the second bet question | [`02b59a7e95…12cee3`](https://preprod.cardanoscan.io/transaction/02b59a7e957264f80fc31d0dfd4e8bfc839dab2764f16cf327e4ee897a12cee3) |

What each browser wallet did in the app:

| Browser wallet | Step | Transaction |
|---|---|---|
| alice | Test ADA from the faucet | [`7c60ac8817…10d5cb`](https://preprod.cardanoscan.io/transaction/7c60ac88176137e03272e8af2effb4dfd38abeee386143133378cbfb2b10d5cb) |
| alice | Lock court stake | [`116df654f9…b7107c`](https://preprod.cardanoscan.io/transaction/116df654f95c3ca8d0aef33ecea051744d644cb33212ca6a0c17ff5123b7107c) |
| alice | Prepare wallet | [`ea0bbe9533…aa3af1`](https://preprod.cardanoscan.io/transaction/ea0bbe953315641a88f889b88df0b04f738b06386133170885a89176c8aa3af1) |
| alice | Lock court stake | [`51a85384df…6635ae`](https://preprod.cardanoscan.io/transaction/51a85384df91d360791a23ed5158227553571a1b3d30c959baa844b02b6635ae) |
| alice | Challenge answer | [`fad4d9bab2…cc9bc1`](https://preprod.cardanoscan.io/transaction/fad4d9bab2824d5ae49855a1b4a05bbcb276b1c6da59ee2acac7df4c17cc9bc1) |
| alice | Open the vote | [`dd4c349689…3b2084`](https://preprod.cardanoscan.io/transaction/dd4c3496898920f332077409bc03971e970c778268c47a733336c960853b2084) |
| alice | Vote NO | [`1b15307f0b…3510f2`](https://preprod.cardanoscan.io/transaction/1b15307f0bff394220cbed494fc7f654dc68e929d5bc2da073bcb4994d3510f2) |
| alice | Bet YES | [`9a48189ca8…1d693b`](https://preprod.cardanoscan.io/transaction/9a48189ca8283ae53dc2044c60f56513926948c7618d2a561716ec70591d693b) |
| alice | Close the vote | [`920f29a430…51099f`](https://preprod.cardanoscan.io/transaction/920f29a430d8e978e4fc9d2f7d456fd5019f4dafe50a1d30722e9ee82851099f) |
| alice | Count the votes | [`6fc7b4d659…6f9e81`](https://preprod.cardanoscan.io/transaction/6fc7b4d65909a3ada8725563dd8faeb7fb69d4b8fe99693054e879d2406f9e81) |
| alice | Settle by the court | [`d04dba39ed…ff75e7`](https://preprod.cardanoscan.io/transaction/d04dba39edd370289c31d4d0725767e0eb3f2657de07bd67bc7d6544caff75e7) |
| carol | Test ADA from the faucet | [`0b2f2af103…eb35da`](https://preprod.cardanoscan.io/transaction/0b2f2af103f0697490f0cbd9d5337878ab189c574350e9d5c425f26934eb35da) |
| carol | Ask question | [`c3ba2f591d…79127e`](https://preprod.cardanoscan.io/transaction/c3ba2f591dc817c754f56e1417d3100bf7dc584e9815b233cd2a206b8279127e) |
| bob | Test ADA from the faucet | [`4f96b82be1…598bc9`](https://preprod.cardanoscan.io/transaction/4f96b82be1d9ffc8cc886cbf38eeff4c2a07e4f72ce339321396dbdcea598bc9) |
| bob | Take offer | [`fd23415584…a00278`](https://preprod.cardanoscan.io/transaction/fd234155842eb4b7c494c2d110d9ef2bf0f78fc66d03f74604dae01c0fa00278) |
| erin | Test ADA from the faucet | [`939fb8f60d…7572b9`](https://preprod.cardanoscan.io/transaction/939fb8f60d143e14a8975b9bd91faeeefdac036573c1fade2fe5748dcc7572b9) |
| erin | Bet YES | [`f5bc695b2a…41cf3b`](https://preprod.cardanoscan.io/transaction/f5bc695b2ac463e82daba91a51b06955b8c2a2d4d3bcaa33e84b8cccfe41cf3b) |
| frank | Test ADA from the faucet | [`5296d8040f…70e492`](https://preprod.cardanoscan.io/transaction/5296d8040f3f5bd2a699c01097f4126fd5ccf323e6d338bc9342f255fc70e492) |
| frank | Take offer | [`98185244a4…99992c`](https://preprod.cardanoscan.io/transaction/98185244a4a1e561f728481b71aeebf37c125620cf14f690e80438b6dd99992c) |

**Payouts checked against the terms** (same file, checked by [`frontend/scripts/verify-court-payout.ts`](frontend/scripts/verify-court-payout.ts))

| Check | Expected | Paid on chain | Result |
|---|---|---|---|
| Court overturn: challenger receives 2 x bond + reward - fee (5 ADA bond, 70 ADA reward, 2% fee = 1.4 ADA) | 78.6 ADA | 78.6 ADA to the challenger, 1.4 ADA to the fee address ([`d04dba39ed…ff75e7`](https://preprod.cardanoscan.io/transaction/d04dba39edd370289c31d4d0725767e0eb3f2657de07bd67bc7d6544caff75e7)) | matches |
| Bet paid by the keeper after a YES answer (2 ADA each side) | 4 ADA to the winner | 4 ADA ([`ea4b684273…dfdb81`](https://preprod.cardanoscan.io/transaction/ea4b68427315000acd72a024774eb2baadbae6ecef25347d35c39ea2a4dfdb81)) | matches |
| Second bet pair, settled by the keeper | 4 ADA pot to the winner | 4 ADA ([`2c66af5507…27b418`](https://preprod.cardanoscan.io/transaction/2c66af5507c78229dd37a31eca546ca20bf87cb874cd6a0b5cc3d8f19827b418)) | matches |

## Why this works the way it does on Cardano

- A settled answer is a UTxO that holds a unique token and is never spent again. A bet reads it as a reference input, so reading costs nothing, locks nothing and cannot be raced by other readers.
- Rights are checked in the transaction, not in a stored list. A script that must approve something runs as a withdraw-zero credential in the same transaction. The same mechanism lets a market of someone else's design use our answer: its resolver credential is our authority script ([`spec/authority.md`](spec/authority.md)).
- The court is the ContractsLibrary DAO. Our dispute transaction mints the DAO's poll itself, with a datum our validator checks field by field, so a challenge cannot open a poll with a different set of options.
- Money moves with exact outputs. Every payout carries a tag that names the one bet or question it pays, so one output cannot be counted for two payments.

### What we use from ContractsLibrary

| Library part | How we use it | Where |
|---|---|---|
| DAO: poll creation (`dao/proposal/mint`) | The dispute transaction mints the court poll and checks its datum, address and thresholds | [`rules.ak`](on-chain/lib/standing_answer/rules.ak), [`court.ts`](off-chain/src/court.ts) |
| DAO: stake, proposal and vote validators | The court itself. Deployed with our court token and thresholds; reference scripts published | [`scripts.ts`](off-chain/src/scripts.ts), [`deploy.ts`](off-chain/src/deploy.ts) |
| DAO: `am_i_the_winner` (proposal effects) | Our three effect scripts (YES, NO, VOID) run only when the poll ended with that winner, in the same transaction as the question's settlement | [`effect_rules.ak`](on-chain/lib/standing_answer/effect_rules.ak), [`effect.ak`](on-chain/validators/effect.ak) |
| DAO: types and helpers (`dao/types`, `dao/utils`) | Read the poll's status and redeemer when a question is settled or expired | [`rules.ak`](on-chain/lib/standing_answer/rules.ak) |
| DAO builders in `@contracts-library/meshjs` | Stake positions, accept draft, vote, end voting, tally, end proposal, reject draft | [`dao.ts`](off-chain/src/dao.ts), [`court.ts`](off-chain/src/court.ts) |
| Settings (`settings/utils`, `settingsScript`) | Our own Settings instance holds the terms new questions are asked under (bond, window, fee, effects). A question copies the terms when asked | [`settings.ak`](on-chain/lib/standing_answer/settings.ak), [`settings.ts`](off-chain/src/settings.ts) |
| Settings for the court | The court's settings launch under a one-time gate, so nobody can change its thresholds after launch | [`launch_gate.ak`](on-chain/validators/launch_gate.ak), [`gate.ak`](on-chain/lib/standing_answer/gate.ak) |
| Pluggable authorization (`authorization.is_authorized`) | Cancelling a question or an offer needs the owner's signature, or the owner's withdraw-zero credential when the owner is a script | [`rules.ak`](on-chain/lib/standing_answer/rules.ak), [`bet_rules.ak`](on-chain/lib/standing_answer/bet_rules.ak) |
| Withdraw-zero registration (`withdraw_zero.accept_registration`) | Effect scripts, the authority adapter and the gate register their stake credentials with it | [`effect.ak`](on-chain/validators/effect.ak), [`authority.ak`](on-chain/validators/authority.ak), [`launch_gate.ak`](on-chain/validators/launch_gate.ak) |
| Library validators inside our tests | Our court tests run the library's real poll and stake validators on the same transaction as ours | [`compose.test.ak`](on-chain/lib/standing_answer/compose.test.ak) |
| MeshJS Settings builders | Launch, propose, apply and close | [`settings.ts`](off-chain/src/settings.ts), [`deploy.ts`](off-chain/src/deploy.ts) |

## Measured

Run against the current main branch. The CI run on the same commit passed, including the devnet part.

| Suite | Result |
|---|---|
| Aiken (`aiken check`, zero warnings) | 2,635 checks, 0 errors. 449 test functions, 22 of them property tests that run many generated cases |
| Off-chain builders and protocol on a simulated chain | 77 tests passed |
| Devnet end-to-end on Yaci (runs in CI, 18 scenarios) | 18 passed in CI. Dispute and court verdict for YES, NO and VOID; no votes; draft never accepted; poll closed by a stranger; unchallenged payout; cancel; fake polls and copies of a question; court token cap; court settings immutable; fields at their size limits; bets on a court verdict, on a void question and on an unchallenged answer; authority credential; Settings changes |
| Frontend (Vitest) | 65 tests passed |
| Keeper and demo bots (Vitest) | 74 tests passed |

Payouts on preprod match the terms to the lovelace (table above). Of the 18 devnet scenarios, "fields at their size limits" builds a transaction with every text field at its maximum and checks it fits.

## Safe by design

[`SECURITY.md`](SECURITY.md) lists every attack we found or thought of, how the validators stop it, and the test that fails if the stop is removed. It covers the answer validator, the court, the court settings and the gate, the off-chain client, bets, the test court token and the authority credential. A negative test changes exactly one thing from a passing test, so it can only fail for that one reason.

A few examples from the table:

- A poll that ended with no winner cannot be used to settle the question, and a disputed question whose poll was closed by a stranger still expires after a fixed grace period instead of locking forever.
- A requester cannot cancel a question that bets rest on. Cancelling writes a void record, so every bet on it refunds at once.
- A challenger cannot reset a wrong answer for free: if the court reaches no result, both bonds go to the sink.
- A copy of a question datum without the question's token is never accepted in its place.

## How it works

```
  Ask                Answer              Challenge window             Final
  reward locked      YES / NO / VOID     anyone may dispute           the answerer is paid
  one source,        + bond locked       (10 min on preprod)
  one UTC time  -->  after the time  --> no dispute ----------------> reward + bond back, minus fee
                                              |
                                           dispute: an equal bond locked,
                                           a court poll opened in the same transaction
                                              |
                                  DAO court:  draft -> voting -> count
                                              |
                       YES / NO / VOID wins ---> the side that matches takes both bonds + reward, minus fee
                       no winner -------------> both bonds to the sink, reward back, recorded VOID

  Bet: maker offers a side and a stake; taker matches it; once the question is Final,
  anyone settles the bet from the final answer. A VOID answer refunds both sides.
```

1. Someone asks a yes/no question with a reward, one named source, one exact UTC time and a rule for when the answer is void. A bet can only be taken once the question can no longer be cancelled.
2. After that time, anyone can answer YES, NO or VOID by locking a bond.
3. If nobody challenges within the window, the answer is final and the answerer takes the reward and the bond back.
4. If someone thinks it is wrong, they lock an equal bond. The same transaction opens a poll in the DAO. People holding the court token vote for YES, NO or VOID.
5. The winning option settles the question. The matching side takes both bonds and the reward, minus the fee.
6. Bets read the final answer. If the answer is VOID, or the court reaches no result, both sides get their stake back.
7. Anyone can submit the time-based steps (finalise, count votes, expire, settle a bet). The keeper does it for the hosted app, and needs no special rights.

Full protocol text: [`spec/answer.md`](spec/answer.md), [`spec/bet.md`](spec/bet.md), [`spec/authority.md`](spec/authority.md).

## What we found building it

Things about cardano-init and ContractsLibrary that took us time, in plain words. Each one is handled in the code.

- **The court token must be a native token.** ADA cannot be staked in the library's DAO, so we mint a capped test token (`tCOURT`) for preprod: [`court_token.ak`](on-chain/validators/court_token.ak).
- **An unregistered winner blocks a poll forever.** If the winning effect's stake credential is not registered, the poll can never end. Deployment registers all three effect credentials with `accept_registration` and then checks it. Some providers report an unregistered credential as active, so the deploy step tries the registration unless the record shows it done.
- **The library's fixed 2 ADA for a poll output falls short for a six-decimal token's datum.** Our builder sizes the poll output for its datum and refuses to build when it is over the validator's cap.
- **The person who opens a poll cannot vote on it at once.** A challenger needs two stake positions, so the app's "lock court stake" step creates two.
- **Settings authority is full trust in the library.** An authority can change what a court does. For the court we use a one-time gate that approves a single transaction, so after launch nobody can propose, apply or close.
- **A poll can be closed with no winner by anyone.** Then nothing forces the question into that transaction. We added an expiry path that works with or without the poll.
- **Indexers disagree.** Indexers list a token's history in different shapes and orders (Yaci's differs from what we first assumed). We confirm a burned poll from the token's whole mint and burn history and treat an unreadable history as "not burned".
- **The wallet caches UTxOs for 10 seconds.** A transaction built right after another can spend something already spent, unless the wallet and the contracts share one provider ([`off-chain/Justfile`](off-chain/Justfile) notes the fix).

## Words we use

| Word | Meaning |
|---|---|
| Question | A yes/no fact with a source, an exact time and a void rule, asked with a reward |
| Answer | YES, NO or VOID, posted with a bond after the question's time |
| Bond | Money the answerer and the challenger each lock. The wrong side loses it |
| Challenge window | Time after an answer in which anyone can dispute it |
| Court | The ContractsLibrary DAO: holders of the court token vote on one poll per dispute |
| Poll | The DAO vote opened by a dispute, with three options: YES, NO, VOID |
| Verdict | The option that wins the poll |
| Final | A settled question. It stays on chain as a record that cannot be spent again |
| VOID | No winner: the fact could not be decided under the question's rule |
| Keeper | Anyone who submits the time-based steps. Needs no authority |
| Burner wallet | A test wallet the app makes in your browser, filled by the faucet |
| Effect | A small script that runs only when the court picks its option |

