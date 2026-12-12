# Claims and how to check them

Every claim made in the README, the app and [SECURITY.md](SECURITY.md), with what it rests on. The last column says how you can check it:

- **Reproducible**: run a command or read a file in this repository.
- **Live link**: open a page or a transaction on the preprod chain.
- **Modelled**: a test or a simulation shows it; it has not been observed on a public chain, or it depends on how the hosted app is run.

Numbers were checked on 11 December 2026: counts from CI run [48847950575](https://github.com/Jennycruzy/cardano-devx-2026/actions/runs/48847950575) (commit `a722cef`) and local runs, chain data from Koios (preprod). Transaction links open in a browser; Cardanoscan refuses scripted requests, so the same transactions were also read through Koios `tx_info`.

## The idea

| Claim | Evidence | How to check |
|---|---|---|
| A bet's result is posted with a bond, anyone can challenge it in a time window, a vote of the ContractsLibrary DAO settles a challenge, and the bet pays out from the final answer. | A full run on preprod: wrong answer [`57e34139c2`](https://preprod.cardanoscan.io/transaction/57e34139c213fe10e087798cd426c3659ab5b3cbaa09b3068dc78bc27855e475), challenge [`8f1250ad61`](https://preprod.cardanoscan.io/transaction/8f1250ad61d81cfba43fe974850c7846c200a484d0fe3f5dac4b22699b0723f8), count [`668e6b9af7`](https://preprod.cardanoscan.io/transaction/668e6b9af7399cfb0a028107205972daedbdbe39f1fb75df54ea77ff2ada198d), settlement [`dd22fd468a`](https://preprod.cardanoscan.io/transaction/dd22fd468a86193fa681f05da14ee556841a3e4e64a0deb96a591b03824e3679). A bet paid from a final answer: [`b569099b1c`](https://preprod.cardanoscan.io/transaction/b569099b1cb48bb23c0712260221d46dfcf0b8cfdea4dfc7190e45f114825d67). | Live link |
| No single key decides who was right. | The answer script has no admin path: a question is settled by an unchallenged window or by a court result, and the court's own settings cannot be changed after launch. Tests `finalise_other_poll_fails`, `rogue_poll_effect_fails`, `the_court_settings_can_not_be_changed`. | Reproducible: `just test-on-chain` |
| One caveat on the line above: only tCOURT staked in the court's stake positions votes, and the voting weight is concentrated. Read from the 8 stake positions on chain on 11 Dec 2026: 1,100 staked by 3 owners; the largest owner (the deployer's key) has 700, 63.64% of the staked total, then 300 (27.27%) and 100 (9.09%). Tokens sitting in a wallet do not vote. | [/app/how](https://bet.38-49-216-59.sslip.io/app/how), "Voting weight", read live from the stake script address | Live link |
| Token holdings, which do not vote by themselves: on preprod the token is claimable and was mostly held by one wallet (see "Not claimed"). | [/app/how](https://bet.38-49-216-59.sslip.io/app/how), "Who holds the court", read live from Koios `asset_addresses`. Before 11 Dec 2026 the deployer held 949,300 of 1,000,000 (94.93%). It then locked 919,300 of that (91.93% of supply) in the script with no spending path, in [c986085f4b](https://preprod.cardanoscan.io/transaction/c986085f4b88ccc0f1399e38d35ca3597fd5a05f6f5712d893c1296c5bb6d915); it keeps 30,000 (3.00%). The faucet holds 47,000 (4.70%), which is 58.24% of the 80,700 that can still move, but unstaked tokens carry no vote. | Live link |
| DefiLlama records that Bodega Market lost $3,600 on 14 August 2026, classed as oracle manipulation, root cause not disclosed. | `https://api.llama.fi/hacks` lists "Bodega Market", amount 3600, classification "Oracle Manipulation", technique "Unknown", date 1786665600 (14 Aug 2026 00:00 UTC). We do not claim to know how the attack worked. | Reproducible: `curl -s https://api.llama.fi/hacks` and look for the name |
| A bet can be at most half its question's bond. | On chain, our Settings hold `maxBetPerBondBps` = 5000 and bond 100 ADA (read through `decodeSettings`). Tests `take_over_the_cap_fails`, `take_tiny_stake_fails`. | Reproducible: `just test-on-chain`; the Settings read is in the deployment check below |
| Bets close at the question's event time; an offer cannot be taken after it, or once an answer is posted. | Tests `take_after_the_event_time_fails`, `take_once_an_answer_is_posted_fails`. Run on chain: offer [`c59a793902`](https://preprod.cardanoscan.io/transaction/c59a79390256a27a62b2749611615eef0cb99f663ea48cebf3cfb8ca2fac2a47), take [`a2f4d1c3c5`](https://preprod.cardanoscan.io/transaction/a2f4d1c3c5f44d688ad5c3aa0c8c1292c49d3377851d5d4934d56b011b04e602). | Reproducible and Live link |
| A void answer, or a court with no result, refunds both sides of a bet. | Tests `settle_void_pays_the_maker_twice_fails` (the refund is exact), `timeout_after_settle_by_ok`; devnet scenarios "bets on a void question" and "no votes". | Reproducible (devnet part runs in CI) |

## Tests and CI

| Claim | Evidence | How to check |
|---|---|---|
| Aiken: 2,887 checks, 0 errors, zero warnings. | `aiken check` prints "Summary 2887 checks, 0 errors, 0 warnings" at the commit named in "Counts re-run". | Reproducible: `just test-on-chain` |
| 511 Aiken test functions, 24 of them property tests. | 511 `test` definitions are in `on-chain/lib` and `on-chain/validators`; 24 of them are property tests (the run reports 487 unit and 24 property). | Reproducible: `grep -rh "^test " on-chain/lib on-chain/validators | wc -l` |
| Off-chain builders and the protocol on a simulated chain: 91 tests. | 91 passed locally (see "Counts re-run"). | Reproducible: `cd off-chain && npm test` |
| Devnet end-to-end on Yaci: 18 scenarios pass in CI. | CI log: `test/devnet.integration.test.ts (18 tests)`, listing each scenario by name. It needs Yaci DevKit and Java 21 and cannot run on a small machine. | Live link (CI run); Reproducible with Yaci |
| Frontend: Vitest tests pass. Keeper and bots: Vitest tests pass. | Frontend 70 at `a722cef` and 74 now; keeper 81 (see "Counts re-run"). | Reproducible: `just test-frontend test-keeper` |
| CI runs `just build` and `just test`, including the devnet part. | [`.github/workflows/test.yml`](.github/workflows/test.yml) sets `CARDANO_INIT_REQUIRE_DEVNET: "1"`; run 48847950575 passed. | Live link |
| Every negative test changes exactly one thing from a passing baseline, so it can only fail for that one reason. | Pattern in `on-chain/lib/standing_answer/*.ak` (`..._works` baseline next to each `..._fails`). We removed the guard for the tests rewritten in commits `3515f71` and `4995e72` and saw them fail. We did not re-run that removal for every test in the repository. | Reproducible by reading; the removal check is Modelled |
| SECURITY.md: each attack row names a test that fails if its fix is removed. | The test names in the table exist in the repository. The removal check above applies. | Reproducible: search each name with `grep -rn` |

## Deployment on preprod

| Claim | Evidence | How to check |
|---|---|---|
| The hashes in `deployments/preprod.json` are what is on chain: the court settings match the parameters (thresholds, phase lengths, validators), nothing is waiting to apply on the court, our Settings name the derived effects, and the three effect credentials are registered. | `verifyDeployment` run against Koios on 11 Dec 2026 returned "OK". | Reproducible: `off-chain/src/deploy.ts` `verifyDeployment(params, provider, 0)` |
| Terms new questions are asked under: challenge window 10 minutes, bond 100 ADA (5 ADA before 12 December 2026 05:11 UTC), fee 2% (200 basis points), largest bet 50% of the bond, record 6 ADA, longest court 16 minutes. | Read from our Settings UTxO on chain: `answerWindow` 600000, `bond` 100000000, `feeBps` 200, `maxBetPerBondBps` 5000, `recordAda` 6000000, `maxCourt` 960000. | Reproducible (decode the datum) |
| Court phases: draft 10 minutes, voting 3, counting 2. Thresholds: create 100, cosign 50, accept 100, vote 50, execute 150. | [`deployments/preprod.json`](deployments/preprod.json), and the same values read back from the court settings by `verifyDeployment`. | Reproducible |
| The bond for new questions changes to 100 ADA at 12 Dec 2026 05:11 UTC. | The pending change on chain has `bond` 100000000 and `applyAfter` 1797052266000 ms (12 Dec 2026 05:11:06 UTC). Proposal transaction [`2bfb6663e8`](https://preprod.cardanoscan.io/transaction/2bfb6663e847faa3e3ef084ec1d3b0ee76d54c06014553889d750af62858a857). A question keeps the terms it was asked under. | Live link |
| Seven reference scripts are published. | The seven outputs in `refs` in `deployments/preprod.json` exist on chain and are unspent (Koios `utxo_info`). | Reproducible |
| All 88 transaction hashes in the README tables exist on preprod. | Koios `tx_status` returned confirmations for all 88. | Reproducible: extract the hashes with `grep -o 'transaction/[0-9a-f]\{64\}' README.md` and ask Koios |
| The court token supply is 1,000,000, minted once. | Koios `asset_addresses` for policy `82105e8c...b7e4` adds up to 1,000,000 across 12 addresses; the mint is the single transaction [`6cbcd375d0`](https://preprod.cardanoscan.io/transaction/6cbcd375d05c6c4db371cf894c1a211b6d6245beb607a9e93ac1c5fcb38fdada). The policy approves only that mint: tests `mints_the_cap_when_the_seed_is_spent`, `no_mint_of_more_than_the_cap`, `no_burn`. | Live link and Reproducible |
| Payouts match the terms to the lovelace. | Read from chain through Koios: the court settlement [`d04dba39ed`](https://preprod.cardanoscan.io/transaction/d04dba39edd370289c31d4d0725767e0eb3f2657de07bd67bc7d6544caff75e7) pays 78.6 ADA to the challenger (2 x 5 ADA bond + 70 ADA reward - 1.4 ADA fee) and 1.4 ADA to the fee address. The keeper's bet payouts [`ea4b684273`](https://preprod.cardanoscan.io/transaction/ea4b68427315000acd72a024774eb2baadbae6ecef25347d35c39ea2a4dfdb81) and [`2c66af5507`](https://preprod.cardanoscan.io/transaction/2c66af5507c78229dd37a31eca546ca20bf87cb874cd6a0b5cc3d8f19827b418) each pay 4 ADA to the winner. | Live link; Reproducible with [`frontend/scripts/verify-court-payout.ts`](frontend/scripts/verify-court-payout.ts) |
| The keeper closes the vote and counts it inside the two-minute count window, and settles the court's result about a minute after. | In the solo replay of 12 December 2026, voting ended 02:07:14 UTC, the keeper closed the vote at 02:07:41 (after one refused try), counted at 02:08:09 and settled at 02:10:33: [`05a07345e4`](https://preprod.cardanoscan.io/transaction/05a07345e4326ed5e97573fdd1ad3b6b80a9870d1036bea5c96a53026d4c85b2), [`4ffb37e84b`](https://preprod.cardanoscan.io/transaction/4ffb37e84b148736e77326c8dab9fd677f5b70110474cc2629f4368f9e06693f), [`98d81c8c3b`](https://preprod.cardanoscan.io/transaction/98d81c8c3b4a9ebbacae2c66eb0c75f412898b52ed817a310c770228bdf43c43). An earlier live run, before the keeper retried inside the window, missed the count and the court ended with no winner. Two runs; not a guarantee. | Live link |
| A disputed question whose poll is gone expires 42 minutes after the answer on preprod (10 + 2 x 16). | `overdueAfter` in `off-chain/src/court.ts` and the validator rule: answer time + window + twice the longest court. Tests `overdue_with_a_winning_poll_still_cannot_expire`, devnet scenario "a poll closed on its own". Not observed on preprod. | Modelled |

## Security

| Claim | Evidence | How to check |
|---|---|---|
| A poll that ended with no winner cannot settle a question; the question still expires after a fixed grace period. | Tests `finalise_with_a_poll_closed_without_a_winner_fails`, `expire_with_a_poll_moving_to_voting_fails`; devnet "a poll closed on its own". | Reproducible |
| A requester cannot cancel a question that bets rest on. Cancelling writes a void record, so every bet on it refunds at once. | A bet can be taken only after the cancel time; tests `cancel_at_the_cancel_time_fails`, `timeout_with_a_cancelled_question_fails`; SECURITY.md row. | Reproducible |
| A challenger cannot reset a wrong answer for free: if the court reaches no result, both bonds go to the sink. | Tests `expire_burns_both_bonds`, `expire_paying_the_bonds_to_the_disputer_fails`. The sink is an address in the terms (see "Not claimed"). | Reproducible |
| A copy of a question datum with no question token is never accepted in its place. | Tests `fake_question_utxo_fails`, `answer_found_by_token_not_by_position`. | Reproducible |
| The court's settings cannot be changed after launch. | The only authority is a one-time gate validator; test `the_court_settings_can_not_be_changed` (propose, apply, close and the gate alone are refused); `verifyDeployment` finds no change waiting. | Reproducible |
| Payouts carry a tag naming the one bet or question they pay, so one output cannot be counted twice. | Tests `two_real_questions_sharing_one_payout_fail`, `settle_two_bets_in_one_transaction_fails`. | Reproducible |
| "Nobody, including this site, can move the money any other way" (How it works page, on a bet). | A bet's stakes sit at the bet script, which pays only the exact tagged outputs on settle, a refund after the timeout, or a cancel signed by the maker. Tests under "Bets and the authority credential" in SECURITY.md. Claimed for the validators, not for the app's test wallets, whose recovery phrase is kept in the browser. | Reproducible |
| The court tests run the library's real poll and stake validators on the same transaction as ours. | `compose_dispute_all_three`, `compose_finalise_by_court_*` in `on-chain/lib/standing_answer/compose.test.ak`. | Reproducible |

## Court token and faucet

| Claim | Evidence | How to check |
|---|---|---|
| 919,300 tCOURT can never be spent or voted with again. | The tokens sit at `addr_test1wq5gl6nh5rm8f3sgp2ka3mfu5skdt2fqhu0spsxnucesdeqxrttf6`, the address of `locked_forever` (script hash `288fea77...`), whose only handler returns False for every datum and redeemer and has no other purpose. Tests `nothing_can_be_spent_with_*` in `on-chain/validators/locked_forever.ak`; the record is [`deployments/preprod-court-lock.json`](deployments/preprod-court-lock.json); transaction [c986085f4b](https://preprod.cardanoscan.io/transaction/c986085f4b88ccc0f1399e38d35ca3597fd5a05f6f5712d893c1296c5bb6d915). The deployer kept 30,000 so the faucet can be refilled; the faucet's own 47,000 covers about 156 claims. | Live link and Reproducible |
| The test token can be made once and cannot be burned or minted again. | Policy in `on-chain/validators/court_token.ak` and `capped_token.ak`; the only transaction it approves spends the chosen seed and mints exactly the cap. Tests `no_mint_without_the_seed`, `no_burn`, `no_second_name_next_to_the_token`. | Reproducible |
| A wallet can claim 300 tCOURT once (a dispute position of 100 and a vote position of 200), and the hosted faucet gives out at most 1,500 tCOURT a day in all. | `CLAIM_*` in `off-chain/src/court-token.ts`. The once-only limit is kept by whoever runs the pool, in the faucet and in the builder's own check, not by the token's policy. | Modelled |
| The hosted faucet funds an address once a day, allows 5 requests per network address per hour, and gives at most 1,500 tCOURT a day. The network address is the one our proxy saw, never the client-written header. | `FaucetLedger` and `DEFAULT_LIMITS` in `frontend/src/lib/faucetRules.ts`; `clientAddress` in `frontend/api/faucet.ts`; the nginx site overwrites `X-Forwarded-For` with the address it saw. Tests `frontend/tests/faucet-limits.test.ts` (forged header values do not add network addresses) and the daily cap in `frontend/tests/faucet.test.ts`. | Reproducible (rules); the hosted setting is Modelled |
| Votes weigh by the tCOURT locked in the voter's stake position; the option with the most weight wins if it reaches 150. | Court thresholds on chain; library rules; the devnet scenarios "the court picks void" and "the court confirms the answer". We did not write the weighting; it is the library's. | Reproducible |

## The app

| Claim | Evidence | How to check |
|---|---|---|
| The page makes a test wallet in your browser and the faucet fills it. No extension, no sign-up. | [/app/start](https://bet.38-49-216-59.sslip.io/app/start). Six separate browser wallets did this in the recorded walk-through: [`7c60ac8817`](https://preprod.cardanoscan.io/transaction/7c60ac88176137e03272e8af2effb4dfd38abeee386143133378cbfb2b10d5cb) is one faucet payment. | Live link |
| The board is kept by the keeper and its demo bots; every card links to its transactions. | [/app](https://bet.38-49-216-59.sslip.io/app). Keeper code in `keeper/src/`. | Live link |
| A labelled demo bot posts a wrong answer on purpose, a new one every six minutes. | Commit `a722cef`; `REPLAY_EVERY_MIN` (default 6) in `keeper/src/config.ts`; the answers are labelled on [/app/replay](https://bet.38-49-216-59.sslip.io/app/replay). The cadence is a setting of the running keeper. | Live link; the cadence is Modelled |
| The simulation next to the replay is a simulation of the one-key path. | It is labelled "simulation" on the page and runs in the browser; it is not a chain run. | Live link |
| The ask page checks the question before you sign: a named source that is not a post or news, a fallback source that differs, one exact UTC time at least ten minutes ahead, an explicit void rule, and no opinion words. | `frontend/src/lib/questionRule.ts` and its tests `questionRule.test.ts`. | Reproducible: `just test-frontend` |
| "Who holds the court" on [/app/how](https://bet.38-49-216-59.sslip.io/app/how) is read from the chain when the page loads: the voting weight (stake positions grouped by owner) first, the token holders second. | `frontend/src/components/Holders.tsx` reads the stake positions with `listPositions` and calls Koios `asset_addresses` through the site's pass-through; the arithmetic is tested in `frontend/src/lib/weight.test.ts` and `holders.test.ts`. Compare with `curl "https://preprod.koios.rest/api/v1/asset_addresses?_asset_policy=82105e8c395a2479410efb7e07cce1f00d2cd6502d0ad3d3ee4ab7e4&_asset_name=74434f555254"`. | Live link; Reproducible |
| The app reads Koios through its own `/api/koios` route, with a fixed allow-list, and never sends a key from the page. | `frontend/api/koios/_forward.ts`, test `frontend/tests/koios.test.ts`. | Reproducible |

## What we took and what we built

| Claim | Evidence | How to check |
|---|---|---|
| All 130 commits are by one author and were made after hacking opened at 12:00 UTC on 10 December; the scaffold commit is dated later than some built commits because history was moved from a private repository. | `git log --format='%an %aI'`: one author; earliest commit `f2d90d2` at 2026-12-10T15:41:53Z; the scaffold commit `ec0a7f6` is dated 2026-12-10T22:10:44Z. | Reproducible |
| The starter's sample contract was removed. | Commit `f74382c`. | Reproducible |
| ContractsLibrary v0.2.0, Aiken 1.1.24, stdlib v4.0.0 are what we build on. | [`on-chain/aiken.toml`](on-chain/aiken.toml), [`on-chain/aiken.lock`](on-chain/aiken.lock). | Reproducible |

## Counts re-run

Run on 11 December 2026 in a clean checkout of commit `a722cef`:

| Suite | Result |
|---|---|
| `aiken check` (Aiken 1.1.24) | Summary 2887 checks, 0 errors, 0 warnings |
| off-chain tests (`npm test`) | 91 passed; the 18 devnet scenarios are skipped locally (no Yaci) and run in CI, where all 18 passed |
| keeper tests | 90 passed |
| frontend tests | 89 passed |

## Not claimed

- No mainnet deployment. Everything runs on Cardano preprod.
- No external audit of this code, and the ContractsLibrary v0.2.0 is beta and unaudited too.
- The court on preprod is a test court run by one operator. Its token is claimable from a faucet. The faucet gives out at most 1,500 a day and the operator's juror stakes 20,000 and votes by the named source, so a crowd of new wallets can not outvote it in a day; but the juror is the operator's key, so on this test court the operator can decide a court, and a patient attacker could still gather weight over many days. The protocol does not prevent that on a claimable token.
- The test token's supply is not spread out. Before 11 December 2026 the largest holder had 94.93% of it (the wallet that minted it). The policy cannot burn, so the deployer locked 919,300 (91.93%) at an address no one can spend from. That does not spread the token: afterwards the faucet, which we run, holds 47,000 of the 80,700 that can move. What votes is only the staked token. On 11 December 2026 it was 1,100 staked by 3 owners, the deployer's key with 63.64%. On 12 December 2026 the operator staked 20,000 in four positions for its juror (see `deployments/preprod-court-juror.json`), so the juror holds most of the voting weight and the deployer's 700 is a few percent. The panel on /app/how shows the voting weight first, names the juror, and shows the token holders second.
- The once-per-wallet limit on the court token claim, and the faucet's rate limits, are kept by the hosted faucet, not by the chain.
- The fee address and the sink address in our Settings are the same operator-controlled address, the wallet that deployed. Bonds forfeited by a court with no result go there.
- The keeper and the demo bots are run by us. The app does not need them to be correct, since anyone can submit the time-based steps, but it needs them for the board to move and for a bet to be settled without someone doing it by hand.
- We did not measure how often a real question would be challenged, and the app's questions are ones the keeper asks. We have not shown that real users would challenge a wrong answer.
- The timing figures (seconds to count, 15 minute court, 42 minute late expiry) come from the preprod runs listed above and from tests; public-network timings can differ.
- The late-expiry path, and the poll closed by a stranger, are shown on the Yaci devnet and in tests, not on preprod.
- A bet can be at most half the bond, but many bets on one question can still add up past the bond (see `spec/bet.md`).
- The cause of the Bodega Market loss is not known to us. We built a challengeable result; we do not say it would have stopped that attack.
