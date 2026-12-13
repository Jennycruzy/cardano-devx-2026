# Standing Answer

**Bet on a fact. Nobody holds the answer key.**

[![test](https://github.com/Jennycruzy/standing-answer/actions/workflows/test.yml/badge.svg)](https://github.com/Jennycruzy/standing-answer/actions/workflows/test.yml)

**Open in seconds:** [standing-answer.vercel.app](https://standing-answer.vercel.app) (no wallet extension: the app makes a test wallet and the faucet fills it) · [Replay a faked result](https://standing-answer.vercel.app/app/replay) · [Live board](https://standing-answer.vercel.app/app) · [Every court run on record](deployments/preprod-court-runs.json)

For reviewers: [JUDGES.md](JUDGES.md) is a 10-minute path, [CLAIMS.md](CLAIMS.md) lists every claim and how to check it, [FEEDBACK.md](FEEDBACK.md) holds our notes on the tools.

Two people bet ADA on a public fact. Whoever is wrong pays, and no single key decides who was right. The answer is posted with a bond, anyone can challenge it inside a time window, and a vote of the ContractsLibrary DAO settles a challenge. The bet reads the final answer and pays out by itself.

A question settles in hours, not weeks. On preprod an answer nobody challenges is final 10 minutes after it is posted; a challenged one is settled by the court about 20 minutes after the challenge, and the hosted keeper closes the vote and counts it in the same block with nobody's help. Try it on [/app/replay](https://bet.38-49-216-59.sslip.io/app/replay), and see every court the keeper closed and counted alone in [`deployments/preprod-court-runs.json`](deployments/preprod-court-runs.json).

## The problem

Every betting market has to answer one question: who says what happened? If one key publishes the result, whoever holds that key decides who gets paid.

Cardano's betting market has been through this. [DefiLlama records](https://defillama.com/hacks) that Bodega Market lost $3,600 on 14 August 2026, classed as oracle manipulation, with the root cause not disclosed. We do not claim to know how that attack worked. We built the part that was missing from the picture: a result that anyone can challenge, where the person who fakes it loses their bond.

A moment from the app: Ama and Kofi disagree about whether ADA will close above a price at 18:00 UTC on Friday, according to one named source. Ama backs YES with 10 ADA and Kofi takes NO, before 18:00, when bets close. At 18:00 a bot posts "NO" with a 100 ADA bond. The source says YES. Ama locks an equal bond and challenges; the vote goes her way; the bot's bond goes to her, and the bet pays the right side. (A bet can be at most half the question's bond, so Ama's 10 ADA fits under the 100 ADA bond, which allows 50 ADA. The app shows each question's bond and largest bet.) Nobody had to trust the bot, the app, or us.

## Links

- Live app (Cardano preprod, no wallet extension needed): https://standing-answer.vercel.app (same app also at https://bet.38-49-216-59.sslip.io/)
- Replay a faked result: https://bet.38-49-216-59.sslip.io/app/replay
- Live board kept by the keeper: https://bet.38-49-216-59.sslip.io/app
- CI (build, every test, and the devnet end-to-end run): [test workflow](https://github.com/Jennycruzy/standing-answer/actions/workflows/test.yml)
- Protocol documents: [`spec/`](spec/README.md). Attack, fix and test table: [`SECURITY.md`](SECURITY.md)

## Judges: start here

| Path | What you do | Time | Wallet needed? |
|---|---|---|---|
| Place a bet | Open [/app/start](https://bet.38-49-216-59.sslip.io/app/start). The page makes a test wallet in your browser and the faucet fills it with test ADA. Then take an open bet on [/app/bets](https://bet.38-49-216-59.sslip.io/app/bets), or ask your own question on [/app/ask](https://bet.38-49-216-59.sslip.io/app/ask). | 2 to 3 minutes | No extension, no sign-up. The burner wallet is created for you. |
| Watch the keeper's board | Open [/app](https://bet.38-49-216-59.sslip.io/app). Questions are asked, answered and settled on a schedule by the keeper and its demo bots. Every card links to its transactions. | 1 minute | No |
| Replay a faked result | Open [/app/replay](https://bet.38-49-216-59.sslip.io/app/replay). A labelled demo bot posts a wrong answer on purpose, and a new one every six minutes, so one is always open to challenge. Challenge it, vote, and watch the court overturn it and the bond change hands. A simulation of the one-key path sits beside it. | The court itself takes about 15 minutes (10 minute draft, 3 minutes of voting, 2 minutes of counting). Or read the recorded run in the table below | Burner wallet to take part; none to watch |
| Read a recorded run | Open any transaction in "Check it yourself" below. | 2 minutes | No |
| Run the tests | `just test-on-chain` runs 2,887 Aiken checks. Full steps in "Run it". | About 3 minutes | No |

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

**The same flow with the updated bet script** ([`preprod-bet-update-run.json`](deployments/preprod-bet-update-run.json)). The bet is offered and matched before the event time, and paid after the answer is final.

| Step | Transaction |
|---|---|
| Ask the question (reward locked, event five minutes away) | [`ab18e3e1ed…3ee42a`](https://preprod.cardanoscan.io/transaction/ab18e3e1edece8115a501460ce018a23acdc0e43200dab80f1d47ee4703ee42a) |
| Maker offers a bet; the offer lasts until the event time | [`c59a793902…ac2a47`](https://preprod.cardanoscan.io/transaction/c59a79390256a27a62b2749611615eef0cb99f663ea48cebf3cfb8ca2fac2a47) |
| Taker matches the bet before the event | [`a2f4d1c3c5…04e602`](https://preprod.cardanoscan.io/transaction/a2f4d1c3c5f44d688ad5c3aa0c8c1292c49d3377851d5d4934d56b011b04e602) |
| Answer with a bond, after the event | [`6d55d3f1bf…853ddf`](https://preprod.cardanoscan.io/transaction/6d55d3f1bf303ce91a236add3f2734ec645edccd0722f7b5c48c1ee843853ddf) |
| Nobody challenged: the answer becomes final | [`d42bb81616…b023cb`](https://preprod.cardanoscan.io/transaction/d42bb816166f6f2224d8a55daa0d0ae0f5bd0826072d1174749c492ce6b023cb) |
| Bet paid out from the final answer | [`b569099b1c…825d67`](https://preprod.cardanoscan.io/transaction/b569099b1cb48bb23c0712260221d46dfcf0b8cfdea4dfc7190e45f114825d67) |

**A faked block-time answer, challenged and overturned by the court** ([`preprod-court-after-update.json`](deployments/preprod-court-after-update.json)). The question names a real source (the preprod chain's block times) and appears under past runs on [/app/replay](https://bet.38-49-216-59.sslip.io/app/replay).

| Step | Transaction |
|---|---|
| Ask a question about a block's time | [`d7de6cd1e0…2eb10f`](https://preprod.cardanoscan.io/transaction/d7de6cd1e0daea087f60a9249a13335c4e8196e3ea79dc70838724e4dc2eb10f) |
| A wrong answer (NO) is posted with a bond | [`57e34139c2…55e475`](https://preprod.cardanoscan.io/transaction/57e34139c213fe10e087798cd426c3659ab5b3cbaa09b3068dc78bc27855e475) |
| Challenge: second bond locked, court poll opened | [`8f1250ad61…0723f8`](https://preprod.cardanoscan.io/transaction/8f1250ad61d81cfba43fe974850c7846c200a484d0fe3f5dac4b22699b0723f8) |
| Poll moves from draft to voting | [`33ba0148cd…87eab7`](https://preprod.cardanoscan.io/transaction/33ba0148cdf3c17947afe6423c9f890696fccddba35d3f4e58a00c690487eab7) |
| Vote YES, the answer the source supports | [`53f3fe22dc…b28f52`](https://preprod.cardanoscan.io/transaction/53f3fe22dc3620d476ad2a031be7bdf2fa6718d47ee50f48b7b905b90ab28f52) |
| Voting ends | [`72952ff6f7…5587b0`](https://preprod.cardanoscan.io/transaction/72952ff6f76472ce77efbe503e1680bf09d058af22664579c4740162a15587b0) |
| Votes counted | [`668e6b9af7…da198d`](https://preprod.cardanoscan.io/transaction/668e6b9af7399cfb0a028107205972daedbdbe39f1fb75df54ea77ff2ada198d) |
| Court's result settles the question: the challenger takes both bonds and the reward | [`dd22fd468a…4e3679`](https://preprod.cardanoscan.io/transaction/dd22fd468a86193fa681f05da14ee556841a3e4e64a0deb96a591b03824e3679) |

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

**A solo court replay on the hosted app, 12 December 2026** ([`preprod-solo-replay.json`](deployments/preprod-solo-replay.json)). One fresh browser wallet, driven in headless Chromium: faucet, lock stake, challenge, vote. The question is `138347e906…`; the demo bot answered YES, the source says NO.

| Step | Transaction |
|---|---|
| Demo bot posts a wrong answer (YES) on a block question | [`1a7b918dd0…4889e1`](https://preprod.cardanoscan.io/transaction/1a7b918dd014c49cf8d853aa2b357970fef9bacb94bbf57d351a03901d4889e1) |
| Visitor's browser wallet challenges: second bond and the poll, one transaction | [`cce03ed1cb…bfba44`](https://preprod.cardanoscan.io/transaction/cce03ed1cb1917d37fe2dc9779d2dcd00852fdfdfea33daf280a0903b4bfba44) |
| The vote is opened | [`2c743c4df7…070b7f`](https://preprod.cardanoscan.io/transaction/2c743c4df76c44c4b74fab705dd4605cff90ed68fe0185dc7362729a77070b7f) |
| The keeper's juror votes NO, by what the named source shows | [`d79f8d37da…9b779d`](https://preprod.cardanoscan.io/transaction/d79f8d37dac114e35b7b04cb0e66cb3ce17da6a96e7a085ec43b1ef9a99b779d) |
| The visitor votes YES | [`b369cc3b8a…7d31c9`](https://preprod.cardanoscan.io/transaction/b369cc3b8aee0a486a69172676f7d7f1258ff5c483df4546e7d94439fc7d31c9) |
| The keeper closes the vote, 20 seconds after voting ended | [`05a07345e4…4c85b2`](https://preprod.cardanoscan.io/transaction/05a07345e4326ed5e97573fdd1ad3b6b80a9870d1036bea5c96a53026d4c85b2) |
| The keeper counts the votes inside the two-minute window | [`4ffb37e84b…06693f`](https://preprod.cardanoscan.io/transaction/4ffb37e84b148736e77326c8dab9fd677f5b70110474cc2629f4368f9e06693f) |
| The court's result settles the question: 68.8 ADA to the challenger | [`98d81c8c3b…f43c43`](https://preprod.cardanoscan.io/transaction/98d81c8c3b4a9ebbacae2c66eb0c75f412898b52ed817a310c770228bdf43c43) |

**Payouts checked against the terms** (same file, checked by [`frontend/scripts/verify-court-payout.ts`](frontend/scripts/verify-court-payout.ts))

| Check | Expected | Paid on chain | Result |
|---|---|---|---|
| Court overturn: challenger receives 2 x bond + reward - fee (5 ADA bond, 70 ADA reward, 2% fee = 1.4 ADA) | 78.6 ADA | 78.6 ADA to the challenger, 1.4 ADA to the fee address ([`d04dba39ed…ff75e7`](https://preprod.cardanoscan.io/transaction/d04dba39edd370289c31d4d0725767e0eb3f2657de07bd67bc7d6544caff75e7)) | matches |
| Bet paid by the keeper after a YES answer (2 ADA each side) | 4 ADA to the winner | 4 ADA ([`ea4b684273…dfdb81`](https://preprod.cardanoscan.io/transaction/ea4b68427315000acd72a024774eb2baadbae6ecef25347d35c39ea2a4dfdb81)) | matches |
| Second bet pair, settled by the keeper | 4 ADA pot to the winner | 4 ADA ([`2c66af5507…27b418`](https://preprod.cardanoscan.io/transaction/2c66af5507c78229dd37a31eca546ca20bf87cb874cd6a0b5cc3d8f19827b418)) | matches |

## The court

**Who holds the voting weight.** Only court token (tCOURT) staked in a court stake position votes. Read from the 33 stake positions on chain on 13 December 2026: 32,000 staked in all, and no one key holds more than 28.12% of it. [/app/how](https://bet.38-49-216-59.sslip.io/app/how) reads the same figures live, with a link for each key.

| Who | Address | Staked weight | Reads |
|---|---|---|---|
| Juror 1 | [`addr_test1qzf3l6ln0t…ygpgtf`](https://preprod.cardanoscan.io/address/addr_test1qzf3l6ln0td8xuurez7kzg5rw45gk05jd3q5ma0m9u6lr99at93qmjryhx9x5we40f95azjsszjc8cccvqfmmdjf9p8qygpgtf) | 9,000 (28.12%), one position | CoinGecko for prices, Koios for blocks |
| Juror 2 | [`addr_test1qrwt466h5v…dyf4ql`](https://preprod.cardanoscan.io/address/addr_test1qrwt466h5vr5ejjrnksgsgjw863edjgwdxf82nm27rrvxmzf9hwj9wy3nknfc0ejj5nfldeqq2de6d6w77syl50sgqcsdyf4ql) | 9,000 (28.12%), one position | Kraken for prices, Koios for blocks |
| Juror 3 | [`addr_test1qz8g8f2p07…2epevl`](https://preprod.cardanoscan.io/address/addr_test1qz8g8f2p07d7rd4yea5dg7sfd6wsz09gyz2ca40y8dvs42jmuedkqgzmy9t7hwfrepljqakxjutvcrnelgw477fs9uzq2epevl) | 9,000 (28.12%), one position | CoinGecko and Kraken for prices (votes VOID when they disagree), Koios for blocks |
| The deployer's key | [`addr_test1qr8gpqrrp0…4lcafq`](https://preprod.cardanoscan.io/address/addr_test1qr8gpqrrp0zazzuvch2zc08j7r3zf72mneg8xle7utcp6xw4jax3yle2zh8m8sy6437vn57ck0z9syhafz8femyex8cs4lcafq) | 700 (2.18%) | Votes by hand |
| Thirteen other wallets: faucet users and test challengers | [stake script](https://preprod.cardanoscan.io/address/addr_test1wp4mw622kt2rg765dxzwue429nm7xprzya77vmt39q0mglqzg538h) | 100 to 600 each, 4,300 in all | Their own judgement |

The three jurors are run by the operator, each on its own key, and each votes in every court by what its own sources show ([`deployments/preprod-court-juror.json`](deployments/preprod-court-juror.json)). Each juror's 9,000 sits in one stake position. The court library takes one vote per position per poll, and a position that is locked by a vote in one court can still vote in another, so each juror puts its whole 9,000 into every court, even when courts overlap: 27,000 from the jurors in each court. Of the 60,700 tCOURT that could still move on 12 December 2026, the faucet held 17,300 (28.50%), the most of any one key; if it staked all of it, it would have held 35.74% of the weight. The other 939,300 sit at an address with no spending path.

**Courts the keeper closed and counted alone** ([`deployments/preprod-court-runs.json`](deployments/preprod-court-runs.json)). In each, a demo bot posted a wrong answer, a separate wallet challenged it and voted for what the source shows, and the hosted keeper did everything else: it closed the vote and counted it in one block, then settled the question.

| Voting ended (UTC) | Closed and counted, same block | Count window ended | Settled | Paid to the challenger |
|---|---|---|---|---|
| 12 Dec 21:25:23 | 21:25:45: [close `0b79f2a114`](https://preprod.cardanoscan.io/transaction/0b79f2a1144aece64fbd9d949655a5288fd35e34722cfae8f3e4e3c83168b48a), [count `bb7f7c4b26`](https://preprod.cardanoscan.io/transaction/bb7f7c4b269f02fb6ab4da200a90f0a82cbd8c49a27002a8c902075b75d6d62b) | 21:27:23 | 21:29:15: [`31e66c212a`](https://preprod.cardanoscan.io/transaction/31e66c212ac5468f9d677a4ca8b827df8fc31d6455bd93559fcaae761241f322) | 258.8 ADA |
| 12 Dec 21:26:42 | 21:27:31: [close `820ba6f6d8`](https://preprod.cardanoscan.io/transaction/820ba6f6d8352bcf375e4377fcd08c68ee456834f099854df70a68b5a129e680), [count `741b103728`](https://preprod.cardanoscan.io/transaction/741b10372801a30437cd19321022b465ced41501c5f1f7a050e84bc88a44ad81) | 21:28:42 | 21:30:25: [`0ed9ad5bce`](https://preprod.cardanoscan.io/transaction/0ed9ad5bceba79a18151939c4691e0596fa828a7b98b094591df1791516f8044) | 258.8 ADA |
| 12 Dec 21:58:30 | 21:58:41: [close `e38c6f16a8`](https://preprod.cardanoscan.io/transaction/e38c6f16a881c7901ab8de72339da542bad4e97a601bdcf13f887ac593b78bb3), [count `32f310aa6a`](https://preprod.cardanoscan.io/transaction/32f310aa6ab5e6f6457d01695ed8495e5e43d6d52ce5424014c1209badbeb983) | 22:00:30 | 22:02:36: [`62005974c4`](https://preprod.cardanoscan.io/transaction/62005974c4e34ad0247f24d151e378c88174d1cb63a75f00d6eb1468daa5e0f3) | 258.8 ADA |
| 13 Dec 14:15:02 | 14:15:52: [close `2ff293c92e`](https://preprod.cardanoscan.io/transaction/2ff293c92ea0c2d5a9b760a948a67869fd77c9e8500dd2a29cf7cc490e395ee0), [count `94bc7d61b7`](https://preprod.cardanoscan.io/transaction/94bc7d61b7b1cd5fbc544ed9c1dee825a4cc107b12c0cdb656043b64ad3011e0) | 14:17:02 | 14:17:46: [`a13ba8f039`](https://preprod.cardanoscan.io/transaction/a13ba8f039c67ac84fda5419a5962a270130214f40a12035498154ba889d6f60) | 258.8 ADA |
| 13 Dec 15:21:25 | 15:21:42: [close `3b41fc7f3d`](https://preprod.cardanoscan.io/transaction/3b41fc7f3d5ab7f5c861b336f46f28f551bb0052785a2500c2b13fdb159b432d), [count `4cce7d7255`](https://preprod.cardanoscan.io/transaction/4cce7d7255557abab6a05b1d750cb357188199d969f0903ff40a0b711b549263) | 15:23:25 | 15:25:18: [`6ee54548d5`](https://preprod.cardanoscan.io/transaction/6ee54548d5c902220a6a4f5d0235f0c184c536fb9faba6828bbe066a4602b684) | 258.8 ADA |
| 13 Dec 16:14:05 | 16:14:21: [close `15898a881b`](https://preprod.cardanoscan.io/transaction/15898a881b9181770cd815bc819d282e60d93bd43c87a0d5209f3f75cd2cd87f), [count `2d931733d8`](https://preprod.cardanoscan.io/transaction/2d931733d83b2b77a8edbda3cc87d9f5c7309068520d576d4b8ba38074894d99) | 16:16:05 | 16:17:54: [`2ef9d60204`](https://preprod.cardanoscan.io/transaction/2ef9d60204bbbc9d90e314ae6e57176cf5715f937abe4dfeb6943bfc2369233b) | 258.8 ADA |
| 13 Dec 16:31:00 | 16:32:16: [close `67a4465474`](https://preprod.cardanoscan.io/transaction/67a44654742492e38a5daf6dc3b59049c9035ee12721c33831f839368ae0f592), [count `e4165fb9c5`](https://preprod.cardanoscan.io/transaction/e4165fb9c5c2fa946ad4ac72366c85f95adfcd40887dc4532358cec98f3a146a) | 16:33:00 | 16:35:19: [`26fd4f4aa6`](https://preprod.cardanoscan.io/transaction/26fd4f4aa6c2a960168477dd610d5eeabd0a9dd276625cfb5dda9fe5a2387112) | 258.8 ADA |

The third court was voted on by the three juror keys, each with its own price source; the first two came before the split, with one juror key. The 13 December rows, in order: a first-time visitor's court (a new browser wallet made on the replay page; nothing pressed after the vote); a challenge sent with 2 min 14 s left and taken 1 min 31 s before the challenge window shut, its validity stopping at the window's end; the first court after each juror's stake went into one position, where the vote read NO 27,200 (three jurors at 9,000 and the challenger's 200); and a court opened by another new wallet that locked its court stake with one press, again NO 27,200. The jurors voted 3,000 each in the first two and 9,000 each in the last two.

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
| Aiken (`aiken check`, zero warnings) | 2,887 checks, 0 errors. 511 test functions, 24 of them property tests that run many generated cases |
| Off-chain builders and protocol on a simulated chain | 100 tests passed |
| Devnet end-to-end on Yaci (runs in CI, 19 scenarios) | 19 passed in CI. Dispute and court verdict for YES, NO and VOID; the vote closed and counted in one block, the count sent before the closing is in a block; no votes; draft never accepted; poll closed by a stranger; unchallenged payout; cancel; fake polls and copies of a question; court token cap; court settings immutable; fields at their size limits; bets on a court verdict, on a void question and on an unchallenged answer; authority credential; Settings changes |
| Frontend (Vitest) | 101 tests passed |
| Keeper and demo bots (Vitest) | 102 tests passed |

Payouts on preprod match the terms to the lovelace (table above). Of the 19 devnet scenarios, "fields at their size limits" builds a transaction with every text field at its maximum and checks it fits.

## Safe by design

[`SECURITY.md`](SECURITY.md) lists every attack we found or thought of, how the validators stop it, and the test that fails if the stop is removed. It covers the answer validator, the court, the court settings and the gate, the off-chain client, bets, the test court token and the authority credential. A negative test changes exactly one thing from a passing test, so it can only fail for that one reason.

A few examples from the table:

- A poll that ended with no winner cannot be used to settle the question, and a disputed question whose poll was closed by a stranger still expires after a fixed grace period instead of locking forever.
- A requester cannot cancel a question that bets rest on. Cancelling writes a void record, so every bet on it refunds at once.
- A challenger cannot reset a wrong answer for free: if the court reaches no result, both bonds go to the sink.
- A copy of a question datum without the question's token is never accepted in its place.

## What each action costs

Read from the preprod transactions recorded in [`deployments/`](deployments/), through Koios: the size, the fee paid and the execution units the scripts used. A transaction may use up to 14,000,000 memory units, 10,000,000,000 steps and 16,384 bytes. Cancel, expiry and timeout were measured on the validators' tests, in [`spec/costs.md`](spec/costs.md). The dearest step, settling by the court, uses 12% of the memory limit and 6% of the step limit.

| Action | Tx size (bytes) | Fee (ada) | Memory | Steps |
|---|---|---|---|---|
| Ask | 1,438 | 0.400 | 524,544 | 194,616,071 |
| Answer | 1,456 | 0.402 | 546,152 | 196,202,693 |
| FinaliseUnchallenged | 1,338 | 0.404 | 616,972 | 235,684,767 |
| Dispute (opens the poll) | 2,389 | 0.693 | 1,427,278 | 519,813,355 |
| Court: accept draft | 730 | 0.292 | 180,447 | 67,549,063 |
| Court: vote | 1,183 | 0.427 | 845,211 | 301,352,409 |
| Court: end voting | 736 | 0.295 | 214,901 | 77,773,375 |
| Court: tally | 1,034 | 0.427 | 879,931 | 314,707,379 |
| FinaliseByCourt | 1,664 | 0.634 | 1,621,488 | 587,088,943 |
| Bet: offer | 405 | 0.173 | 0 | 0 |
| Bet: take | 5,366 | 0.436 | 524,253 | 194,946,526 |
| Bet: settle | 5,125 | 0.413 | 380,642 | 145,016,618 |
| Protection: lock | 480 | 0.177 | 0 | 0 |
| Protection: settle | 3,942 | 0.358 | 347,587 | 130,384,548 |
| Authority: register | 3,878 | 0.328 | 30,766 | 8,236,076 |
| Vesting: claim by answer | 4,077 | 0.356 | 256,281 | 90,471,783 |

Bet, protection and vesting transactions are larger because those scripts are carried inside the transaction; the answer and court scripts are read from reference scripts. The method, the transaction links, the per-script split, the actions measured with `aiken check` instead (cancel, the expiry paths, timeouts, the protection refund) and the size of every validator are in [`spec/costs.md`](spec/costs.md). Run `node off-chain/scripts/costs.mjs` to reproduce the table.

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

## Other contracts that use the answers

A settled answer is a public record, so a contract that has nothing to do with bets can pay out from it. Two were run on preprod, each against its own real question; both questions were settled on chain before any vault paid out. The site lists both contracts, the question each one read, and their live state at [/app/uses](https://bet.38-49-216-59.sslip.io/app/uses).

- The **vesting contract** read a question asked in the keeper's own wording and settled by the answer bot and the keeper with no help from us:
  > Is the ADA/USD price on CoinGecko at or above 0.1200 USD at 22:49 UTC on 2026-12-11?

  Asked in [`3e306f170a`](https://preprod.cardanoscan.io/transaction/3e306f170a7815127c3e570446444b7908829e4b7889c9c70151525702e4c1ee), answered in [`fd561f1065`](https://preprod.cardanoscan.io/transaction/fd561f1065224a62b99450396604e0a3accbde37e71387fe60f9137d97e35cd0), settled **Yes** in [`2aee6fd717`](https://preprod.cardanoscan.io/transaction/2aee6fd717b2b5687dbff29311cff919f6a7623aa829377c898663c462d5ad49).
- The **price protection** script read a question its own run asked:
  > Is this protection run still on the preprod network?

  Asked in [`d229491099`](https://preprod.cardanoscan.io/transaction/d229491099ccb4c5deffbde48118aa82ef4a60cd8d2687732db9b1608d0dd242), answered in [`c31ea020bc`](https://preprod.cardanoscan.io/transaction/c31ea020bc9762e3dc9ac29d89bc2a37653fa28073851514192efbc2cf8726ec), settled **Yes** in [`e6bfc75573`](https://preprod.cardanoscan.io/transaction/e6bfc7557308ee4c659fe7a400e5172584158f0439f433bf57d5bf12f0395de3) once nobody challenged it.

**The ContractsLibrary vesting contract, unchanged.** The library's vesting contract takes a *credential* as its beneficiary, and a script credential is satisfied by a withdrawal of zero from that script (`authorization.is_authorized`). We gave it the authority script of one result of this question (`authority(answer_policy, question_nft, outcome)`): it passes only in a transaction that references the question's record, with the token under the answer script's own policy at the answer script's address, settled with exactly that result. A copy of the datum elsewhere, a different question's record, an open question and a void question all fail. The vesting script is the library's compiled script as published; nothing of it was changed or rebuilt. Two vaults were locked on the ADA/USD question, one waiting for Yes and one for No.

| Step | Transaction |
|---|---|
| Register the Yes and No credentials of the question | [`7884d92fbb`](https://preprod.cardanoscan.io/transaction/7884d92fbb27b44d978893bf920668a1eb961e4c83ca94c1d144e2cbe261f88f) |
| Lock 3 ADA in the library's vesting contract, released on Yes | [`f91494b5d6`](https://preprod.cardanoscan.io/transaction/f91494b5d668d6d6225a2608f4728e1062242e6b4524b7899cf210bd590c1a31) |
| Lock 3 ADA in the library's vesting contract, released on No | [`280cb3b53f`](https://preprod.cardanoscan.io/transaction/280cb3b53fc7b0f5c860c62fd379f5478d22d16f022e46dc882abad892ebcb3d) |
| Open the Yes vault after the question settled Yes (any wallet can build this) | [`7c60a393f2`](https://preprod.cardanoscan.io/transaction/7c60a393f201cbc2970bbd3f6d80effec2218629b43e2607562a57a4af9ad25b) |

Refused before anything was sent, by the script's own check: opening the Yes vault while the question was only answered, and opening the No vault once the question had settled Yes. The messages are saved in [`deployments/preprod-consumers.json`](deployments/preprod-consumers.json). Anyone can build the opening transaction once the answer is final, and the funds go to whoever builds it, so this suits funds meant to be taken by whoever acts on the result (a keeper, a treasury bot), not funds meant for one person.

**Price protection** ([`spec/protection.md`](spec/protection.md)). A new script, `protection(answer_policy)`. Someone locks ADA against a question and names a beneficiary and the result that pays them. When the question settles with that result the beneficiary is paid; on any other result, or if the question is void, the funder is paid; if the question never settles, the funder is refunded after a deadline that is also past the moment the question itself could expire, plus a day, so a court verdict counted at the last moment is recorded first. Anyone can submit the settling transaction, because the script only accepts the right payout. It reads the question with the same `read_final` the bet uses. Two vaults on the protection run's question: one pays the beneficiary on Yes, the other on No.

| Step | Transaction |
|---|---|
| Lock 5 ADA, pays the beneficiary on Yes | [`360cdf9cbf`](https://preprod.cardanoscan.io/transaction/360cdf9cbf502df230c44be7d4e3f7893d8f7741174f4182d2537ca9438cd816) |
| Lock 5 ADA, pays the beneficiary on No | [`065080e87a`](https://preprod.cardanoscan.io/transaction/065080e87afe8ac3babb7e014f0548a34e131b1000330e99a94f8d52176d1860) |
| Settle the Yes vault: 5 ADA to the beneficiary | [`242114c122`](https://preprod.cardanoscan.io/transaction/242114c1226ad0c94fbdf8d23d672364170d2fb5cc5f79bd1455014b394596ff) |
| Settle the No vault: 5 ADA back to the funder | [`8c0892ced6`](https://preprod.cardanoscan.io/transaction/8c0892ced6e1e3d322ef0c61c60530923c42c5190e789bb4cd8af3acf5f09dc1) |

Tests: 39 Aiken checks in `protection.test.ak` (right and wrong result for each party, not settled, answered, disputed, a copied question at another address, another question's token, another policy, the question spent instead of read, a short or mis-tagged payout, a pointer address, tokens left behind, two vaults in one transaction, the refund before its deadline and while the court could still run, and a refund with a settled record shown). On the simulated chain, 9 scenarios run the library's vesting contract and the protection script through the real validators for Yes, No and void.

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

## Built during the hackathon and taken from the starter

| Taken from the starter or the library | Built during the hackathon |
|---|---|
| The `cardano-init` scaffold: folder layout, top-level `Justfile`, Yaci devnet scripts, the blueprint-to-off-chain bundling step | All validators: answer, bet, authority, effect, court token and launch gate, with their rules and 511 Aiken tests |
| ContractsLibrary v0.2.0 (Apache-2.0): the DAO validators, Settings, `withdraw_zero`, `authorization`, and the `@contracts-library/meshjs` builders | Transaction builders for every action, the deploy and verify code, and the devnet end-to-end suite |
| Aiken stdlib, MeshJS, Yaci DevKit | The keeper, the demo bots, the frontend and its server, the faucet |
| The sample gift card contract that came with the scaffold (removed) | `spec/` protocol documents, `SECURITY.md`, the preprod deployment and every transaction record in `deployments/` |

The `cardano-init` scaffold commit is dated later than some of the built commits because the history was moved from a private working repository into this public one on 10 and 11 December. Every commit was written after hacking opened at 12:00 UTC on 10 December.

## Run it

**Frontend against preprod, one command**

```bash
cp frontend/.env.example frontend/.env.local   # optional: the defaults already point at preprod
just frontend                                  # opens http://localhost:5173
```

No key is needed: the page reads Koios (preprod) through its own `/api/koios` pass-through. To use your own key, set `VITE_BLOCKFROST_KEY` (Blockfrost preprod project id), or `VITE_KOIOS_TOKEN` for a Koios key, in `frontend/.env.local`. These values are public in the page, so use a read-only key. The page reads the validators from [`deployments/preprod.json`](deployments/preprod.json). The faucet button needs the server (`npm --prefix frontend run build && npm --prefix frontend start`) with `FAUCET_MNEMONIC` set; every variable is listed in [`frontend/.env.example`](frontend/.env.example).

**Keeper and bots**

```bash
KEEPER_MNEMONIC="..." just keeper
```

Other variables are listed in [`keeper/src/config.ts`](keeper/src/config.ts).

## Verification

```bash
just build    # Aiken build (writes the blueprint), off-chain library, frontend
just test     # Aiken checks, off-chain tests, frontend tests, keeper tests, then the Yaci devnet end-to-end
```

`just test` needs Aiken 1.1.24, Node 22 and Yaci DevKit (`npm install -g @bloxbean/yaci-devkit@0.12`, Java 21) for the devnet part. Without Yaci, run `just build-on-chain test-on-chain test-off-chain test-frontend test-keeper`. [CI](.github/workflows/test.yml) runs `just build` and `just test` with the devnet required on every push.

## Deployment on Cardano preprod

Record: [`deployments/preprod.json`](deployments/preprod.json). The same hashes are read back from the chain by `verifyDeployment` after every deploy.

| Script | Hash (also the policy id of the tokens it mints) | Address |
|---|---|---|
| Answer (questions, bonds, records) | `469cdee4b88bf15e4704c3f435436b52f179195c794e79280d2541c0` | [`addr_test1wprfehhyhz9lzhj8qnplgd2rddf0z7get3u5u7fgp5j5rsql7v78l`](https://preprod.cardanoscan.io/address/addr_test1wprfehhyhz9lzhj8qnplgd2rddf0z7get3u5u7fgp5j5rsql7v78l) |
| DAO poll (library) | `e51708a94c727cde059b1d2f7499dba22290c4cfb8c174ccbc1d906e` | [`addr_test1wrj3wz9ff3e8ehs9nvwj7ayemw3z9yxye7uvzaxvhsweqmsc6qyyc`](https://preprod.cardanoscan.io/address/addr_test1wrj3wz9ff3e8ehs9nvwj7ayemw3z9yxye7uvzaxvhsweqmsc6qyyc) |
| DAO stake positions (library) | `6bb7694ab2d4347b546984ee66aa2cf7e30462277de66d71281fb47c` | [`addr_test1wp4mw622kt2rg765dxzwue429nm7xprzya77vmt39q0mglqzg538h`](https://preprod.cardanoscan.io/address/addr_test1wp4mw622kt2rg765dxzwue429nm7xprzya77vmt39q0mglqzg538h) |
| DAO votes (library) | `e55090154540e31ae2e1b995a88a4536d971938e48df797f3ecbd3ac` | [`addr_test1wrj4pyq4g4qwxxhzuxuet2y2g5mdjuvn3eyd77tl8m9a8tq3ulhww`](https://preprod.cardanoscan.io/address/addr_test1wrj4pyq4g4qwxxhzuxuet2y2g5mdjuvn3eyd77tl8m9a8tq3ulhww) |
| Settings, our terms (library) | `0302c70def2f91b93d2ff0382f1ea94261bdeba817a1067746268196` | [`addr_test1wqps93cdauherwfa9lcrstc749pxr00t4qt6zpnhgcngr9sjfh4mk`](https://preprod.cardanoscan.io/address/addr_test1wqps93cdauherwfa9lcrstc749pxr00t4qt6zpnhgcngr9sjfh4mk) |
| Settings, the court (library) | `8278a1106a9b2a3afdbaba3a5761ac5c6974538550edf08c28b50507` | [`addr_test1wzp83ggsd2dj5whah2ar54mp43wxjazns4gwmuyv9z6s2pcmamjg6`](https://preprod.cardanoscan.io/address/addr_test1wzp83ggsd2dj5whah2ar54mp43wxjazns4gwmuyv9z6s2pcmamjg6) |
| Bet | `ffb965fc1d613f3b0f438c03c2b3055a3d0e6d118f6c1454cf724aec` | [`addr_test1wrlmje0ur4sn7wc0gwxq8s4nq4dr6rndzx8kc9z5eaey4mqc6c8z3`](https://preprod.cardanoscan.io/address/addr_test1wrlmje0ur4sn7wc0gwxq8s4nq4dr6rndzx8kc9z5eaey4mqc6c8z3) |

The bet script is derived from the answer script hash and the fee below, as the app does; one script serves every question. The bet script was updated so that an offer can only be taken before the question's event time and while it has no answer. The transactions in the first run below were made with the earlier bet script, at [`addr_test1wrwa2h26u58pdy9n3a9vvz6mzh59ku0rqu2mratat2l3k2ge6t89f`](https://preprod.cardanoscan.io/address/addr_test1wrwa2h26u58pdy9n3a9vvz6mzh59ku0rqu2mratat2l3k2ge6t89f); they stay readable on Cardanoscan. The run after the update has its own table.

Court token: `82105e8c395a2479410efb7e07cce1f00d2cd6502d0ad3d3ee4ab7e4` name `74434f555254` (tCOURT). Capped at 1,000,000, minted once; one wallet can claim a fixed share from the pool once.

Effect and gate credentials (stake credentials, registered on chain):

| Credential | Hash | Stake address |
|---|---|---|
| Effect: court says YES | `7ed6e4467bdf975aee55ba7cdf03664788c9259ed5d84a91aa3c0078` | `stake_test17plddezx000ewkhw2ka8ehcrverc3jf9nm2asj534g7qq7qvjr3gn` |
| Effect: court says NO | `af4c7f93c80e52471e97f1e58056ac1867e3a3128ebd290b852e39f1` | `stake_test17zh5cluneq89y3c7jlc7tqzk4svx0carz28t62gts5hrnugnjkdp3` |
| Effect: court says VOID | `713d40660a7119843310f93efb491ffe6cee49c01cf1f84bc267b23d` | `stake_test17pcn6srxpfc3nppnzruna76frllxemjfcqw0r7ztcfnmy0gk0xlpp` |
| One-time gate of the court settings | `d829f793686861502bbc91b9d4e92c6587d68d9679b8b51517902e3f` | `stake_test17rvznaundp5xz5pthjgmn48f93jc045djeum3dg4z7gzu0c2tzhtm` |

Reference scripts (so users do not pay for script bytes in each transaction):

| Script | Reference script UTxO |
|---|---|
| Answer | [`ea53b26ea8…#0`](https://preprod.cardanoscan.io/transaction/ea53b26ea823a6dadd88f320545dd4833dabbf12757631dbdbb6a3db436e9b33) |
| Vote | [`ea53b26ea8…#1`](https://preprod.cardanoscan.io/transaction/ea53b26ea823a6dadd88f320545dd4833dabbf12757631dbdbb6a3db436e9b33) |
| Stake | [`cf331dc82b…#0`](https://preprod.cardanoscan.io/transaction/cf331dc82b317e3d580e7c8daa4be3035e104564e7fcd8ac4221d6b9d1292a5b) |
| Poll | [`cf331dc82b…#1`](https://preprod.cardanoscan.io/transaction/cf331dc82b317e3d580e7c8daa4be3035e104564e7fcd8ac4221d6b9d1292a5b) |
| Effect YES | [`42aa18abca…#0`](https://preprod.cardanoscan.io/transaction/42aa18abca681735568124910055df699956d56328aa063f924d2b0716cc0528) |
| Effect NO | [`42aa18abca…#1`](https://preprod.cardanoscan.io/transaction/42aa18abca681735568124910055df699956d56328aa063f924d2b0716cc0528) |
| Effect VOID | [`42aa18abca…#2`](https://preprod.cardanoscan.io/transaction/42aa18abca681735568124910055df699956d56328aa063f924d2b0716cc0528) |

Deployment transactions:

| Deployment step | Transaction |
|---|---|
| Mint the court token | [`6cbcd375d0…8fdada`](https://preprod.cardanoscan.io/transaction/6cbcd375d05c6c4db371cf894c1a211b6d6245beb607a9e93ac1c5fcb38fdada) |
| Register the one-time gate | [`4eb03847a8…3988ca`](https://preprod.cardanoscan.io/transaction/4eb03847a8605e3a68daaa535d8d5b1e8b39f29151b99623933a57a39a3988ca) |
| Launch the court settings | [`d821246bdd…b3f170`](https://preprod.cardanoscan.io/transaction/d821246bdd014b38a700c0c9a74ae82ee0a42945c5d9d595113c2af508b3f170) |
| Launch our Settings | [`c14d17f722…f62749`](https://preprod.cardanoscan.io/transaction/c14d17f7221a3f9eefa4b5b41213ab7c505573601d873a4828831375e4f62749) |
| Publish reference scripts (1) | [`ea53b26ea8…6e9b33`](https://preprod.cardanoscan.io/transaction/ea53b26ea823a6dadd88f320545dd4833dabbf12757631dbdbb6a3db436e9b33) |
| Publish reference scripts (2) | [`cf331dc82b…292a5b`](https://preprod.cardanoscan.io/transaction/cf331dc82b317e3d580e7c8daa4be3035e104564e7fcd8ac4221d6b9d1292a5b) |
| Publish reference scripts (3) | [`42aa18abca…cc0528`](https://preprod.cardanoscan.io/transaction/42aa18abca681735568124910055df699956d56328aa063f924d2b0716cc0528) |
| Register the three effect credentials | [`ce387c2ee7…1f1c69`](https://preprod.cardanoscan.io/transaction/ce387c2ee7acd9f115e3df0c4541f73a40c2680c5ad4155f4635af304a1f1c69) |

### Settings values

Terms new questions are asked under (set at launch, [`off-chain/scripts/deploy.ts`](off-chain/scripts/deploy.ts)):

| Term | Value |
|---|---|
| Challenge window | 10 minutes |
| Bond (answer and challenge) | 100 ADA (5 ADA before 12 December 2026 05:11 UTC; questions keep the bond they were asked under) |
| Fee on a question | 2% (200 basis points) |
| Largest bet on a question | 50% of its bond |
| Record kept on a settled question | 6 ADA |
| Longest court | 16 minutes (draft 10, voting 3, counting 2, plus one minute) |
| Bet fee | 1% (100 basis points); a fee under 1.2 ADA is waived |
| Court thresholds | create 100, cosign 50, accept 100, vote 50, execute 150 (court token units) |
| Settings apply delay | 24 hours; changes touch new questions only. The bond went from 5 to 100 ADA: proposed in [`2bfb6663e8…58a857`](https://preprod.cardanoscan.io/transaction/2bfb6663e847faa3e3ef084ec1d3b0ee76d54c06014553889d750af62858a857), applied in [`0a5bdfdb83…6d55f5`](https://preprod.cardanoscan.io/transaction/0a5bdfdb830be6989dbde1a81ff40251a2e15af4a3af47ee4debdba5d86d55f5). Moving the sink to the address with no spending path was proposed in [`fe506584de…88327b`](https://preprod.cardanoscan.io/transaction/fe506584deeb0fd66592ae969dde8fae852d6e81aa5cea0a9d1596226888327b) and applied in [`7b1dc74f22…5c07a9`](https://preprod.cardanoscan.io/transaction/7b1dc74f22161579964faede381d0efa425d8711d377145d83b4cb629a5c07a9) on 13 December 2026 |

## Limits

- The court is the holders of a test token on preprod. A mainnet court would use a real token with its own distribution.
- The test token was first held almost entirely by the deployer (949,300 of 1,000,000, 94.93%). Its policy cannot burn, so the deployer sent 919,300 to the address of a script with no spending path on 11 December 2026, in [`c986085f4b…b6d915`](https://preprod.cardanoscan.io/transaction/c986085f4b88ccc0f1399e38d35ca3597fd5a05f6f5712d893c1296c5bb6d915), and 20,000 more on 12 December, in [`c765a4fe52…435732`](https://preprod.cardanoscan.io/transaction/c765a4fe5276f3fb6d0de7df1e52966a061dd761aa91ba36afe15378a6435732). It keeps 8,800. Of the 60,700 that can still move, the faucet holds 17,300 (28.50%), the most of any one key. Only tCOURT staked in court stake positions votes: 32,000 on 13 December 2026, with each of the operator's three juror keys at 9,000 in one position (28.12%) and the deployer's key at 700 (2.18%). [`/app/how`](https://bet.38-49-216-59.sslip.io/app/how) shows the voting weight and the holders live.
- A vote counts for the amount of tCOURT locked in the voter's stake position, and the option with the most weight wins. The test token comes from the faucet: each address can claim 300 once (24 hours between funding the same address, 5 requests per network address per hour on the hosted app). The faucet gives out at most 1,500 tCOURT a day in all (kept across restarts) and reads the caller's address from our own proxy, not from a client-written header. The operator stakes 27,000 tCOURT for three jurors on separate keys, each voting in every court by what its own sources show, so a crowd of new wallets can not outvote them in a day. One operator runs all three keys, so together they can decide a court on this test deployment, and a patient attacker could still gather weight over many days. For prices the jurors read different sources (CoinGecko, Kraken, and both); for block facts all three read Koios, the one public preprod block source we found that answers without a key. What anyone could win by deciding a court is limited to that question's bonds and reward, and to the bets on it, each capped at half the bond. See [`SECURITY.md`](SECURITY.md).
- A bet pays out when someone finalises the question and settles the bet. Both are open to anyone; the hosted keeper does it, and a deadline lets anyone refund a bet if a question never settles.
- A bet is capped at half the bond of its question (50 ADA at the 100 ADA bond; 2.5 ADA on questions asked under the earlier 5 ADA bond), and bets close at the question's event time. Many bets on one question can still add up past the bond. The residual risks are listed in [`spec/bet.md`](spec/bet.md) and [`SECURITY.md`](SECURITY.md).
- The ContractsLibrary is beta software (v0.2.0) and has not been audited, and neither has this code.

## License

Apache-2.0. See [`LICENSE`](LICENSE). Built on cardano-init and ContractsLibrary by IOG (both Apache-2.0).
