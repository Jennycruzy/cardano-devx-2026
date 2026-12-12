# What each action costs

Measured on Cardano preprod. The limits per transaction are 14,000,000 memory
units, 10,000,000,000 steps and 16,384 bytes.

## Method

1. `off-chain/scripts/costs.mjs` reads the transactions recorded in
   `deployments/` and asks Koios (`tx_info` with script details) for each: its
   size in bytes, its fee, and the memory and steps each script used. Run it
   with `node off-chain/scripts/costs.mjs` (add `--json` for the raw numbers).
   `KOIOS_TOKEN`, if set, only lifts Koios's daily request limit.
2. The memory and steps are the ones the ledger charged (the redeemer's
   execution units), summed over the scripts of the transaction. The fee is the
   fee paid on chain, which covers size, execution units and any reference
   script bytes read.
3. Actions that were not run on preprod (cancel, the three expiry paths, the
   bet timeout, cancelling an offer, the protection refund) are measured with
   `aiken check` on the validators' own tests, which report the units the
   script uses on a modelled transaction. Those figures leave out the fee and
   the size, and any other script in the transaction (a court expiry also runs
   the court's poll script).

## Recorded transactions

| Action | Tx size (bytes) | Fee (ada) | Memory | Steps | Of the tx limit (mem / steps) | Transaction |
|---|---|---|---|---|---|---|
| Ask | 1,438 | 0.400 | 524,544 | 194,616,071 | 3.7% / 1.9% | [`d7de6cd1e0…2eb10f`](https://preprod.cardanoscan.io/transaction/d7de6cd1e0daea087f60a9249a13335c4e8196e3ea79dc70838724e4dc2eb10f) |
| Answer | 1,456 | 0.402 | 546,152 | 196,202,693 | 3.9% / 2.0% | [`57e34139c2…55e475`](https://preprod.cardanoscan.io/transaction/57e34139c213fe10e087798cd426c3659ab5b3cbaa09b3068dc78bc27855e475) |
| FinaliseUnchallenged | 1,338 | 0.404 | 616,972 | 235,684,767 | 4.4% / 2.4% | [`d42bb81616…b023cb`](https://preprod.cardanoscan.io/transaction/d42bb816166f6f2224d8a55daa0d0ae0f5bd0826072d1174749c492ce6b023cb) |
| Dispute (opens the poll) | 2,389 | 0.693 | 1,427,278 | 519,813,355 | 10.2% / 5.2% | [`8f1250ad61…0723f8`](https://preprod.cardanoscan.io/transaction/8f1250ad61d81cfba43fe974850c7846c200a484d0fe3f5dac4b22699b0723f8) |
| Court: accept draft | 730 | 0.292 | 180,447 | 67,549,063 | 1.3% / 0.7% | [`33ba0148cd…87eab7`](https://preprod.cardanoscan.io/transaction/33ba0148cdf3c17947afe6423c9f890696fccddba35d3f4e58a00c690487eab7) |
| Court: vote | 1,183 | 0.427 | 845,211 | 301,352,409 | 6.0% / 3.0% | [`53f3fe22dc…b28f52`](https://preprod.cardanoscan.io/transaction/53f3fe22dc3620d476ad2a031be7bdf2fa6718d47ee50f48b7b905b90ab28f52) |
| Court: end voting | 736 | 0.295 | 214,901 | 77,773,375 | 1.5% / 0.8% | [`72952ff6f7…5587b0`](https://preprod.cardanoscan.io/transaction/72952ff6f76472ce77efbe503e1680bf09d058af22664579c4740162a15587b0) |
| Court: tally | 1,034 | 0.427 | 879,931 | 314,707,379 | 6.3% / 3.1% | [`668e6b9af7…da198d`](https://preprod.cardanoscan.io/transaction/668e6b9af7399cfb0a028107205972daedbdbe39f1fb75df54ea77ff2ada198d) |
| FinaliseByCourt | 1,664 | 0.634 | 1,621,488 | 587,088,943 | 11.6% / 5.9% | [`dd22fd468a…4e3679`](https://preprod.cardanoscan.io/transaction/dd22fd468a86193fa681f05da14ee556841a3e4e64a0deb96a591b03824e3679) |
| Bet: offer | 405 | 0.173 | 0 | 0 | 0.0% / 0.0% | [`c59a793902…ac2a47`](https://preprod.cardanoscan.io/transaction/c59a79390256a27a62b2749611615eef0cb99f663ea48cebf3cfb8ca2fac2a47) |
| Bet: take | 5,366 | 0.436 | 524,253 | 194,946,526 | 3.7% / 1.9% | [`a2f4d1c3c5…04e602`](https://preprod.cardanoscan.io/transaction/a2f4d1c3c5f44d688ad5c3aa0c8c1292c49d3377851d5d4934d56b011b04e602) |
| Bet: settle | 5,125 | 0.413 | 380,642 | 145,016,618 | 2.7% / 1.5% | [`b569099b1c…825d67`](https://preprod.cardanoscan.io/transaction/b569099b1cb48bb23c0712260221d46dfcf0b8cfdea4dfc7190e45f114825d67) |
| Protection: lock | 480 | 0.177 | 0 | 0 | 0.0% / 0.0% | [`360cdf9cbf…8cd816`](https://preprod.cardanoscan.io/transaction/360cdf9cbf502df230c44be7d4e3f7893d8f7741174f4182d2537ca9438cd816) |
| Protection: settle | 3,955 | 0.358 | 343,693 | 127,807,071 | 2.5% / 1.3% | [`242114c122…4596ff`](https://preprod.cardanoscan.io/transaction/242114c1226ad0c94fbdf8d23d672364170d2fb5cc5f79bd1455014b394596ff) |
| Authority: register | 3,878 | 0.328 | 30,766 | 8,236,076 | 0.2% / 0.1% | [`7884d92fbb…61f88f`](https://preprod.cardanoscan.io/transaction/7884d92fbb27b44d978893bf920668a1eb961e4c83ca94c1d144e2cbe261f88f) |
| Vesting: claim by answer | 4,077 | 0.356 | 256,281 | 90,471,783 | 1.8% / 0.9% | [`7c60a393f2…9ad25b`](https://preprod.cardanoscan.io/transaction/7c60a393f201cbc2970bbd3f6d80effec2218629b43e2607562a57a4af9ad25b) |

Per script:

| Action | Script | Purpose | Memory | Steps |
|---|---|---|---|---|
| Ask | answer | mint | 524,544 | 194,616,071 |
| Answer | answer | spend | 546,152 | 196,202,693 |
| FinaliseUnchallenged | answer | spend | 616,972 | 235,684,767 |
| Dispute (opens the poll) | answer | spend | 774,060 | 274,506,240 |
| Dispute (opens the poll) | stake | spend | 313,296 | 120,243,765 |
| Dispute (opens the poll) | proposal | mint | 339,922 | 125,063,350 |
| Court: accept draft | proposal | spend | 180,447 | 67,549,063 |
| Court: vote | stake | spend | 425,648 | 153,201,612 |
| Court: vote | vote | mint | 419,563 | 148,150,797 |
| Court: end voting | proposal | spend | 214,901 | 77,773,375 |
| Court: tally | vote | spend | 363,725 | 134,581,977 |
| Court: tally | proposal | spend | 474,383 | 168,726,540 |
| Court: tally | vote | mint | 41,823 | 11,398,862 |
| FinaliseByCourt | proposal | spend | 181,471 | 61,979,337 |
| FinaliseByCourt | answer | spend | 796,239 | 304,814,757 |
| FinaliseByCourt | proposal | mint | 44,623 | 11,846,862 |
| FinaliseByCourt | effectYes | reward | 599,155 | 208,447,987 |
| Bet: take | bet | spend | 524,253 | 194,946,526 |
| Bet: settle | bet | spend | 380,642 | 145,016,618 |
| Protection: settle | protection | spend | 343,693 | 127,807,071 |
| Authority: register | authority (yes) | cert | 15,383 | 4,118,038 |
| Authority: register | authority (no) | cert | 15,383 | 4,118,038 |
| Vesting: claim by answer | 22de5b9b | spend | 80,197 | 31,670,830 |
| Vesting: claim by answer | authority (yes) | reward | 176,084 | 58,800,953 |

Answer, poll, stake, vote and effect scripts are used from reference scripts,
which is why those transactions are small. The bet, protection and vesting
scripts are carried inside the transaction, which is why a bet take or settle
is about 5 KB. A script held as a reference script would bring them to about
1 KB.

The most expensive step of a question's life is settlement by the court
(FinaliseByCourt): about 12% of the memory limit and 6% of the step limit,
because it runs the answer script, the poll script twice and an effect script.
Opening the poll (Dispute) is the next, at 10% of memory. Every action fits well
within a single transaction with room to spare.

## Not run on preprod

These ran as `aiken check` tests on the validators; the numbers are what the script spent in the test transaction, not figures from a submitted transaction.

| Action | Test | Memory | Steps |
|---|---|---|---|
| CancelAsk | `cancel_before_event_works` | 703,422 | 244,503,653 |
| Expire, poll closed with no winner (rejected draft) | `expire_after_reject_draft_works` | 1,191,846 | 434,521,495 |
| Expire, poll ended with no winner | `expire_after_no_winner_works` | 1,185,140 | 432,531,854 |
| Expire, no poll left (orphan) | `orphan_expires_once_overdue` | 904,782 | 327,037,814 |
| Bet: timeout (both sides refunded) | `timeout_with_an_unsettled_question_ok` | 583,537 | 207,834,919 |
| Bet: cancel an offer | `cancel_by_the_maker_ok` | 96,074 | 41,266,011 |
| Protection: refund after the deadline | `an_unsettled_question_refunds_the_funder_after_the_deadline` | 620,633 | 208,917,768 |

A real expiry that closes a poll also runs the court's poll script; its cost shows in the FinaliseByCourt row above (the poll script's spend and burn lines).


## Script sizes

Compiled size of each validator before parameters (`on-chain/plutus.json`,
from `aiken build`), and the size of the script as used on chain once its
parameters are applied (Koios `plutus_contracts`, from the transactions above).

| Validator | Blueprint (bytes) | On chain, parameters applied (bytes) |
|---|---|---|
| answer | 9,031 | 9,113 |
| bet | 4,409 | 4,535 |
| protection | 3,330 | 3,364 |
| authority | 1,609 | 1,689 |
| effect | 2,786 | 2,864 |
| court_token | 285 | not used on preprod |
| launch_gate | 184 | not used on preprod |
| locked_forever | 94 | not used on preprod |
| DAO stake (library) | n/a | 5,725 |
| DAO poll (library) | n/a | 5,966 |
| DAO vote (library) | n/a | 4,217 |

Where a validator has several handlers (mint, spend, withdraw, publish), the
blueprint holds one script, so the size is the same for all of them.
