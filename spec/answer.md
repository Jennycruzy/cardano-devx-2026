# Bonded answer protocol

## Purpose

A contract on Cardano that needs a real-world fact (did the price close above
a level, did a match end in a win) has no way to read it without trusting a
key. This protocol turns one yes/no question into an on-chain record that
anyone can answer and anyone can challenge, and that any contract can read
once it is final. No key decides the result.

1. A **requester** posts a question with a reward, one named source, one exact
   time and a rule for when the answer is void.
2. After that time, anyone can **answer** Yes, No or Void by locking a bond.
3. If nobody challenges within the window, the answer is final. The answerer
   takes the reward and the bond back, minus a fee.
4. A **disputer** who thinks the answer is wrong locks an equal bond. The same
   transaction opens a poll in the DAO of the contracts library, with three
   options: Yes, No and Void.
5. The option the DAO votes for settles the question. The side that matches it
   takes both bonds and the reward, minus the fee.
6. If the DAO reaches no result, both bonds go to a sink address, the reward
   returns to the requester, and the question is recorded as Void.

## Actors

| Actor | Role |
|---|---|
| Requester | Asks the question and funds the reward. Can withdraw it only while no answer can race it. |
| Answerer | Anyone. Locks a bond with an answer. |
| Disputer | Anyone. Locks an equal bond and opens the court poll. |
| Court | The DAO of the contracts library: stakers vote on the poll. Its proposal script proves the verdict. |
| Keeper | Anyone. Submits the time-based transactions (finalise, end poll, expire). Needs no authority. |
| Reader | Any contract that reads a final question by its token. |

## State machine

States live in the datum of one UTxO that holds the question token.

```
            Ask
             |
           Open ----CancelAsk----> Final (Cancelled, answer Void, reward back to requester)
             |
           Answer
             |
         Answered ----FinaliseUnchallenged----> Final (Unchallenged)
             |
          Dispute
             |
         Disputed ----FinaliseByCourt----> Final (Court)
             |
           Expire ------------------------> Final (Expired, answer Void)
```

| Transition | Who | When |
|---|---|---|
| Ask: nothing to Open | Requester | Any time. Mints the question token. |
| CancelAsk: Open to Final (Cancelled) | Requester (signature, or withdraw-0 for a script) | Before `cancel_by` (upper bound strictly below it), or after the answer deadline with no answer. `cancel_by` is set at Ask and must be at or before the event time; bets open only from it. The token stays: the question becomes a void record that holds `record_ada`, and the reward goes back, so bets that rely on the question refund at once. |
| Answer: Open to Answered | Anyone | Whole validity range between event time and answer deadline. Adds exactly one bond. |
| Dispute: Answered to Disputed | Anyone | Upper bound strictly before the answer time plus the window. Adds exactly one bond and mints one poll token. |
| FinaliseUnchallenged: Answered to Final | Anyone | Lower bound at or after the answer time plus the window. |
| FinaliseByCourt: Disputed to Final | Anyone | In the transaction that ends the poll with a declared winner. |
| Expire: Disputed to Final | Anyone | In the transaction that closes the poll without a winner (rejected draft, or ended with no winner); or, with no poll in the transaction, from the answer time plus the window plus two `max_court` on. |

A Final question can never be spent. It stays at the script as a permanent,
readable record.

## Data

### Datum

```
AnswerDatum { question, terms, state }

Question {
  text (<= 256 bytes), source (<= 128), void_rule (<= 128),
  cancel_by <= event_time, event_time, answer_by (POSIX ms),
  requester: Address, reward (lovelace)
}

Terms {   -- copied from the Settings UTxO when the question is asked
  answer_window (ms), bond, fee_bps, fee_address,
  effect_yes, effect_no, effect_void,   -- three distinct script hashes
  max_court (ms), sink_address, max_bet_per_bond_bps, record_ada
}

State =
  Open
  Answered  { answer, answerer, at, evidence_url (<= 128 bytes) }
  Disputed  { answer, answerer, disputer, at, evidence_url, proposal_id }
  Final     { answer, evidence_url, how: Unchallenged | Court | Expired }
```

`at` is the upper bound of the answering transaction, so an answer cannot be
backdated to shorten its window.

### Redeemers

```
MintAction  = Ask { seed_ref } | Burn   (Burn is always refused)
Action      = CancelAsk | Answer { answer, answerer, evidence_url }
            | Dispute | FinaliseUnchallenged | FinaliseByCourt | Expire
```

### Parameters

| Validator | Parameters |
|---|---|
| `answer` | `settings_policy`, `settings_token` (Settings NFT, read only at Ask); `proposal_policy` (the DAO proposal script hash) |
| `effect` | `proposal_policy`, `answer_hash`, `outcome` (Yes, No or Void) |

The question token is named `blake2b_256(serialise(seed_ref))` where
`seed_ref` is an input spent by the Ask transaction, so every token name is
unique.

## Rules

### Rules for every spend

- The spent UTxO holds exactly one question token.
- The transaction has exactly one input at the answer script address.
- Outputs are found by token or by address and tag, never by position.
- A Final question cannot be spent.
- The continuation sits at the same full address, has an inline datum and no
  reference script.

### Why one script input per transaction

The answer, bet and protection scripts each refuse a transaction that spends
two of their own UTxOs (`rules.ak` `load_own`, `bet_rules.ak` `validate_spend`,
`protection_rules.ak` `validate_spend`). The reason is double satisfaction: a
payout check looks for an output that pays a given address a given amount, and
if two inputs of the same script run in one transaction, a single output can
satisfy both checks, so one of the two beneficiaries is never paid.

The contracts library's guidance is not to assert totals over the whole
transaction, because that stops other scripts from sharing a transaction with
yours. This rule is not a total. It counts only the inputs at this script's own
address, so any number of other scripts (the court's, the library's vesting,
the other two scripts here) can still run in the same transaction; the tests
`a_bet_and_a_vault_each_need_their_own_payout` and
`a_bet_and_a_vault_both_settle_with_their_own_payouts` show a bet and a
protection vault settled together. Every payout is also tagged with the
output reference of the UTxO it pays for (the datum of the payout output), so
an output can never be counted for two different spent UTxOs. The count of
own inputs is what makes that tag enough: with one input per script the tag
names the only spent UTxO the output can belong to. Batching several of one
script's UTxOs in one transaction is refused on purpose; each is settled by its
own transaction, which anyone can submit.

### Address rule

Every address stored in a datum (requester, answerer, disputer, fee address,
sink address) must be one a ledger output can carry: a 28-byte payment hash,
and a stake part that is either absent or an inline 28-byte credential.
Pointer addresses are refused.

### Ask

- Mints exactly one token, named from the spent seed input.
- State is Open. Terms equal the Settings datum exactly.
- Output at the answer script address, value exactly reward + `record_ada` +
  token.
- Numbers are bounded: 0 <= `cancel_by` <= `event_time`, 0 <= `event_time` < `answer_by` < 2^48, 0 <= reward <=
  45e15. Byte caps on text, source and void rule.
- Fee is zero or at least 1.2 ADA.
- Terms are sane: bond, window and `max_court` positive and bounded, 0 <=
  `fee_bps` <= 10000, `record_ada` at least 6 ADA, three distinct 28-byte
  effect hashes, valid fee and sink addresses.

### Answer

- Lower bound >= `event_time`, upper bound <= `answer_by`.
- Bond exactly `terms.bond` is added; nothing else changes.
- Evidence at most 128 bytes; answerer passes the address rule.

### Dispute

- Upper bound < `at` + `answer_window`.
- Exactly one bond added.
- The transaction mints exactly one token under `proposal_policy`; its name is
  recorded as `proposal_id`.
- The output holding that token sits at the proposal script address, holds only
  lovelace (at most 5 ADA) and the token, and has no reference script.
- Its datum lists exactly `[effect_yes, effect_no, effect_void]` as results,
  is a Draft whose cosigning stake reaches the accept threshold, and its three
  phase lengths are positive and sum to at most `max_court`.
- The disputer passes the address rule.
- The poll output sits at exactly the proposal script address with no stake
  part, so polls can be listed by that address.
- The disputer signs with a court stake position that holds at least
  `max(create, accept)` of the court's thresholds. The proposal script requires
  it. The position is locked to the poll until the poll's draft phase would
  end, and its stake cannot vote meanwhile.
- The poll starts at the upper bound of the validity range, which the disputer
  picks. A disputer can therefore start the court as late as the end of the
  answer window, and the court then lasts up to `max_court` from there.

### FinaliseUnchallenged

- Lower bound >= `at` + `answer_window`.
- Answerer is paid `bond + reward - fee`; the fee address is paid `fee`.

### FinaliseByCourt

- The input at the proposal script address holding the token `proposal_id` is
  spent with `EndProposal { winner: Some(h) }`, and the token is burned.
- `h` is one of the three effects. It maps to a verdict (Yes, No or Void).
- The record becomes `Final { answer: verdict, how: Court }`.
- If the verdict equals the answer, the answerer is paid `2*bond + reward -
  fee`; otherwise the disputer is. The fee address is paid `fee`.

### Expire

- Either the poll input with token `proposal_id` is spent with `RejectDraft` or
  `EndProposal { winner: None }`, and its token is burned;
- or no poll input is in the transaction and the lower bound is at or after
  `at` + `answer_window` + 2 * `max_court`.
- The record becomes `Final { answer: Void, how: Expired }`.
- `2*bond` goes to the sink address; the reward returns to the requester.

A failed poll can be closed on its own, without the question: the court's
scripts do not ask for it, and no effect script runs when nobody wins. That
would leave the question disputed for ever with the poll token burned. The
second way out exists for that case. The poll starts before `at` +
`answer_window` and lasts at most `max_court`; one more `max_court` is the
grace for a keeper to settle a poll that has a winner. A keeper must therefore
submit FinaliseByCourt within the grace after the tally ends. If it does not
and the poll is still unspent, the question stays disputed until someone
settles the poll; once the poll is gone by any other route, the question
expires as Void and both bonds go to the sink.

This path relies on one assumption: a keeper, or the winner of the question,
submits FinaliseByCourt within the grace after the tally ends. The grace is
`max_court`; pick a generous one on a public network (hours, not seconds). The
SDK enforces the other half: `expire` takes the no-poll path only when the
history of the poll token shows its burn on chain. A poll that an indexer does
not list, or a history that can not be read, is refused rather than treated as
closed.

### Record and payouts

- The Final record holds at least `record_ada` lovelace plus exactly the
  question token. A larger record (a top-up) is allowed.
- Every payout is an output with the question token name as inline datum. A
  payout is matched by address and tag, so one output cannot pay two
  questions. Two dues to one address need one output of the combined size.

## Effect scripts

`effect(proposal_policy, answer_hash, outcome)` is a withdraw-0 script, with a
publish handler that accepts only registration of its stake credential (the
library's `accept_registration`). Three instances stand for Yes, No and Void.
The DAO's proposal script forces the winner's script to run, but cannot tell
which poll it served, so the effect checks that itself. A withdrawal passes
only if all hold:

1. The library's `am_i_the_winner` holds: exactly one proposal input, spent
   with `EndProposal { winner: Some(this script) }`.
2. The transaction burns that proposal input's token.
3. The transaction has exactly one input at the answer script. It holds
   exactly one question token, its state is `Disputed` with `proposal_id`
   equal to the burned poll's token, and it is spent with `FinaliseByCourt`.
4. The continuation of that question, found by token, sits at the same address
   and is `Final { answer: outcome, how: Court }`.

## How the DAO court is composed

The question never talks to the DAO beyond one dispute transaction and one
settlement transaction.

- **Dispute** mints a proposal token through the DAO's proposal script (the
  disputer spends a stake position that holds enough staked tokens). The
  question datum records the token name as `proposal_id`. The poll's results
  are the three effect hashes from the question's Terms.
- **Voting** is ordinary DAO voting: AcceptDraft, votes, EndVotingStage,
  TallyVotes. The question is not involved.
- **Settlement.** Anyone ends the poll with `EndProposal`. If a strict winner
  reached the execute threshold, its effect script runs, and the same
  transaction settles the question (FinaliseByCourt). The proposal script has
  already checked the winner against the tally; the answer script and the
  effect script check that the same poll, the same question and the same
  verdict are involved.
- **No result** (draft not accepted in time, tie, too few votes) is closed by
  `RejectDraft` or `EndProposal { winner: None }`. The same transaction can
  Expire the question.
- The effect stake credentials must be registered before any dispute, or a
  poll that one of them wins can never end.
- The DAO's own Settings should be controlled by an always-failing script so
  nobody can change the court's rules or scripts. The Terms of a question are
  copied at Ask, so later changes to our own Settings cannot touch a live
  question.

## Invariants

1. One token per question. It never leaves the script and is never burned: every question ends as a record, including a cancelled one.
2. Value is conserved: the continuation holds exactly what is expected and
   every lovelace that leaves goes to a payout of that action.
3. Payouts are tagged with the question token name.
4. The answer, answerer and answer time never change after Answer.
5. Answer is never before the event time; Dispute is strictly inside the
   window; unchallenged finalisation is at or after it; Expire needs proof of
   a poll closed without a winner, or the court time and grace passed with
   no poll in sight.
6. Terms are frozen at Ask. No later action reads Settings.
7. Disputed exists only with a freshly minted poll whose results are exactly
   this question's three effects, in order. FinaliseByCourt needs that poll
   ending in the same transaction.
8. Final is permanent and cannot be spent.
9. A failed court pays no one involved: both bonds go to the sink.
10. One question per transaction.
11. One poll settles one question: the poll token is minted in its Dispute,
    and invariant 10 stops a second question sharing it.

## Threat model

Test names are in `on-chain/lib/standing_answer/`.

| Attack | Check | Test |
|---|---|---|
| Answer before the event | lower bound >= event time | `answer_before_event_fails` |
| Backdate an answer | `at` is the upper bound | `answer_backdated_to_the_lower_bound_fails` |
| Dispute after the window | upper < at + window | `late_dispute_fails` |
| Finalise early | lower >= at + window | `early_finalise_fails` |
| Dispute with a fake poll (wrong results, order, timing, address, no mint) | full result list, address and mint checks | `dispute_wrong_results_order_fails`, `dispute_with_the_poll_at_another_address_fails`, `dispute_without_minting_a_poll_fails`, `dispute_court_longer_than_allowed_fails` |
| Settle with another poll's verdict | poll found by the token in the question | `finalise_other_poll_fails` |
| End the poll without settling the question | effect needs the question input and continuation | `end_proposal_without_question_fails` |
| Trigger an effect from a rogue poll | effect compares poll token with `proposal_id` | `rogue_poll_effect_fails` |
| A losing effect runs | `am_i_the_winner` | `losing_effect_does_not_run` |
| One payout for two questions | payout tags, one question per transaction | `two_questions_one_payout_fails`, `two_real_questions_sharing_one_payout_fail` |
| Steal lovelace on a continuation | exact value, pinned address, no reference script | `continuation_address_pinned_to_another_address`, `continuation_with_reference_script_fails`, `prop_answer_continuation_value_is_exact` |
| Admin changes Settings mid-life | terms copied at Ask | no action reads Settings after Ask (`ask_terms_differing_from_settings_fails`) |
| Self-dispute to reset a wrong answer | Expire sends both bonds to the sink | `expire_burns_both_bonds` |
| Orphaned question (poll closed alone, question left behind) | Expire without a poll once the court time and grace have passed | `orphan_expires_once_overdue`, `orphan_does_not_expire_one_ms_early`, `a_rejected_draft_closes_without_the_question`, `orphan_cannot_finalise_by_court`, `orphan_cannot_be_cancelled` |
| Poll hidden behind a foreign stake credential | poll address pinned | `dispute_with_the_poll_behind_a_stake_credential_fails` |
| Expire races a real verdict | Expire needs a poll closed without a winner | `expire_with_winning_poll_fails`, `expire_after_reject_draft_works`, `expire_after_no_winner_works` |
| Fake question UTxO (copied datum, no token) | the token is required | `fake_question_utxo_fails`, `dispute_of_a_fake_question_fails` |
| Two questions disputed with one poll | one answer-script input | `two_questions_one_proposal_fails`, `two_questions_one_poll_fails` |
| Oversized bond to price out disputes | bond is exact | `oversized_bond_fails` |
| Oversized evidence, address or number bloats a transaction | byte caps, address rule, integer bounds | `real_oversized_evidence_fails`, `bloated_answerer_fails`, `bloated_requester_fails`, `bloated_deadline_fails` |
| Unpayable answerer locks the funds | address rule | `unpayable_answerer_fails`, `pointer_answerer_fails` |
| Settled record too small to exist | record at least `record_ada`, floor 6 ADA | `max_size_record_fits_in_record_ada`, `max_size_record_below_record_ada_fails` |
| Bad terms (negative bond, shared effects) | terms checked at Ask | `negative_bond_fails`, `yes_and_no_sharing_an_effect_fails` |
| Mint a question straight into Final | state must be Open | `mint_non_open_fails` |
| Extra tokens on the question | exact value | `dust_token_fails` |
| Wrong verdict mapping | effect hash to verdict from Terms | `prop_effect_hash_maps_to_its_verdict`, `prop_unknown_hash_maps_to_no_verdict` |
| Court payout leaks or pays the loser | exact dues, winner by verdict | `prop_court_settlement_conserves_value`, `prop_court_paying_the_loser_fails` |

### Residual risks

- The court is as honest as its stakers, as with any token-voted oracle. Bonds
  at least the size of the reward and a cap per bond on dependent bets make a
  bribe costly.
- A disputer facing apathetic voters loses the bond when the court reaches no
  result.
- A poll that cannot be accepted in its draft phase expires the question as
  Void.
- A disputer needs a court stake position of at least `max(create, accept)`.
  Anyone holding court stake can dispute; the stake is locked while the poll
  runs.
- A disputer can delay the start of the court up to the end of the answer
  window.
- A keeper that does not settle a winning poll within the grace after the
  tally lets the question end as Void if the poll is closed another way.
- Whoever controls the DAO's Settings controls the court. Deploy it under an
  always-failing authority.
