# Bet

A two-party wager on the result of a question. It is a consumer of the answer
protocol: it only reads the question (see `authority.md`) and never spends it.

## Actors

| Actor | Role |
|---|---|
| Maker | Locks a stake and names a side (Yes or No). |
| Taker | Adds an equal stake on the other side. |
| Anyone | Submits Settle and Timeout. Needs no authority. |

## Script

`bet(answer_policy, fee_bps, fee_address)`, spend only.

```
Datum Offer   { question_nft, side: Yes|No, maker, stake, taker_by }
Datum Matched { question_nft, maker_side, maker, taker, stake, settle_by }
Redeemer      Take { taker } | Settle | Cancel | Timeout
```

## State machine

```
  Offer ----Take----> Matched ----Settle----> paid from the Final record
    |                    |
  Cancel (maker)       Timeout (after settle_by, question shown open or disputed) --> both refunded
```

Creating an Offer is a plain payment to the script address with the datum. No
script runs, so every check happens at Take. An offer that can never be taken
can only be cancelled by its maker. A datum that does not decode as a bet
cannot be spent by anyone; the off-chain builder never makes one.

## Rules

Every spend:

- exactly one input of the transaction is at the bet script address;
- every payout carries the bet's own output reference as inline datum, and a
  recipient is paid by address and tag, so one output can never pay two bets;
- addresses (maker, taker, fee address): 28-byte payment hash, stake part
  none or inline 28 bytes, no pointer.

**Take**

- The question is a reference input holding its token at the answer address,
  and its state is not `Final`.
- The validity range starts at or after the question's `cancel_by`, so a bet
  never rests on a question its requester can still take back.
- `side` is Yes or No.
- `min_stake <= stake` (2 ada) and
  `stake <= terms.bond * terms.max_bet_per_bond_bps / 10000`.
- The offer UTxO holds exactly `stake` lovelace and nothing else.
- `fee_bps` is 0 to 1000 and the fee address is well formed.
- The validity range ends at or before `taker_by`.
- `terms.max_court <= margin` (7 days).
- Exactly one output at the script: same address, no reference script,
  exactly `2 * stake` lovelace, datum `Matched` with the same question, maker
  and stake, `maker_side = side`, the taker from the redeemer, and
  `settle_by = answer_by + answer_window + max_court + margin`, all from the
  question's own frozen terms.

**Settle**

- `read_final` gives the verdict from a reference input.
- The winner (the side equal to the verdict) is paid `2 * stake - fee`; the
  fee address is paid `fee`. `fee = 2 * stake * fee_bps / 10000`, and a fee
  below 1.2 ada is waived, so no payout is too small to exist.
- A VOID verdict refunds each side its own stake in full, with no fee.

**Cancel**: the maker authorises (signature or withdrawal); the datum must be
an Offer.

**Timeout**: lower bound at or after `settle_by`, and the question is shown as
a reference input in the Open or Disputed state; both sides are refunded their
stake. A settled question settles its bets (a cancelled one is a void record,
so it refunds them too), and an answered one has to be finalised first, so
hiding the record can not dodge a result. Because the question's token never
leaves the script, it can always be shown.

## Invariants

- Payouts add up to exactly `2 * stake` for every verdict (property tests).
- No payout without a Final record or a timeout.
- A matched bet is only ever created by Take from an offer of exactly its
  stake, with both stakes locked.
- One payout output cannot serve two bets (tagging, plus one bet input).

## Threat table

| Attack | Stop | Test |
|---|---|---|
| Take on a settled question | state must not be Final | `take_final_question_fails` |
| Fake question (wrong address / policy / token) | reference lookup by pinned policy and address | `take_fake_question_at_another_address_fails`, `settle_fake_question_fails` |
| Oversized bet to outweigh the bond | cap per bond | `take_over_the_cap_fails` |
| Dust or junk in the offer | exact value | `take_offer_with_a_junk_token_fails` |
| Change the maker, taker, side, stake or deadline in the matched datum | full datum equality | `take_matched_changes_*`, `take_matched_with_*_settle_by_fails` |
| Redirect the matched output | address pinned, one script output | `take_output_at_another_stake_address_fails`, `take_with_a_second_script_output_fails` |
| Take after the deadline | upper bound check | `take_after_the_offer_expired_fails` |
| Pay the loser, underpay, skip the fee | payout check | `settle_pays_the_loser_fails`, `settle_underpaying_the_winner_fails`, `settle_without_the_fee_fails` |
| Untagged or foreign-tagged payout | tag = own reference | `settle_untagged_payout_fails`, `settle_payout_tagged_for_another_bet_fails` |
| Two bets, one payout | one bet input per transaction | `settle_two_bets_in_one_transaction_fails` |
| Void with a fee or one side only | full refund | `settle_void_*_fails` |
| Cancel by someone else, or a matched bet | maker signature, Offer only | `cancel_*_fails` |
| Early timeout | lower bound | `timeout_one_millisecond_early_fails` |
| Timeout with the Final record shown or hidden, or on an answered question | the question must be shown open or disputed | `timeout_with_a_settled_question_fails`, `timeout_without_showing_the_question_fails`, `timeout_with_an_answered_question_fails` |
| The requester cancels a question that has bets | cancelling writes a void record instead of burning, so the bets refund at once | `cancel_keeps_the_question_as_a_void_record` |
| Pointer addresses | address rule | `take_*_with_pointer_fails` |

## Residual risks

- Settling relies on someone finalising the question and then settling the
  bet. Both are open to anyone; `settle_by` (the longest court, its grace
  period and a 7 day margin after the answer deadline) gives them time. A
  keeper that finalises and settles every matched bet as soon as it can is
  part of the hosted app.
- `settle_by` is not the latest time a record can exist: finalising has only a
  lower bound, so a record may appear after it. That is why Timeout needs the
  question shown open or disputed rather than only "no record".
- A question can be cancelled only before its `cancel_by`, and bets can be
  taken only from it, so no matched bet exists on a question that can still
  vanish. After the answer deadline with no answer a cancel records void, the
  same result as expiry.
- A payout to a Plutus V1 script address can not spend an inline datum; use a
  key or a V2 or V3 script address.
- The Matched output keeps the offer's stake credential, so the maker's stake
  key delegates both stakes.
- `registerAuthority` registers three credentials per question and each
  registration deposit stays locked; register only the results a market uses.
- Many bets on one question can add up past its bond. The cap is per bet.
  Front ends should show the total open against the bond.
- A Take is allowed only while the question is Open and before its event time,
  so nobody takes a bet on a result that is already known. The SDK and the app
  also close every offer ten minutes before the event (`offer` refuses a later
  `taker_by`), because the answer to a price question is nearly known in the
  last minutes. That ten-minute lead is enforced when the offer is made, not by
  the script.
- A bet script spends one of its own UTxOs per transaction; see "Why one
  script input per transaction" in `answer.md`.
- A Matched UTxO created by a plain payment, not by Take, is the creator's own
  money and affects nobody else.

## Using it

1. Maker: `offer` with the question id, side, stake and `taker_by`.
2. Taker: `take` the offer (reads the question, locks the matching stake).
3. When the question is Final: anyone calls `settle`.
4. If the maker changes their mind before a taker: `cancelBet`.
5. If the question never settles: after `settle_by`, anyone calls `timeoutBet`.
