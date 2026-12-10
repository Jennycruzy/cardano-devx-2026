//// The same transaction run through every script that must approve it: the
//// question's own rules, and the court's real proposal, stake and effect
//// rules. A transaction that one of them refuses cannot be submitted, so the
//// fixtures used by the other tests are checked here to be real.

use aiken/interval
use cardano/transaction.{Spend, Transaction}
use contracts_library/dao/proposal/mint as pmint
use contracts_library/dao/proposal/spend as pspend
use contracts_library/dao/stake/spend as sspend
use contracts_library/dao/types as dao
use standing_answer/effect_rules
use standing_answer/mock.{
  as_data, dao_settings, dispute_tx, dispute_upper, draft_datum, draft_length,
  effect_of, expire_tx, gov_name, gov_policy, policy, poll_at, proposal_address,
  proposal_id, proposal_policy, proposal_ref, question_ref, results, stake_datum,
  stake_ref, tally_datum,
}
use standing_answer/rules
use standing_answer/types.{
  Dispute, Expire, FinaliseByCourt, No, Verdict, Void, Yes,
}

fn dispute_all_three(tx: Transaction) -> Bool {
  and {
    rules.validate_spend(Dispute, tx, question_ref(), proposal_policy),
    pmint.validate_create_proposal(
      dao_settings(),
      gov_policy,
      gov_name,
      proposal_policy,
      1,
      results(),
      tx,
    ),
    sspend.validate_stake_create_proposal(
      dao_settings(),
      gov_policy,
      gov_name,
      stake_datum([]),
      stake_ref(),
      tx,
    ),
  }
}

test compose_dispute_all_three() {
  dispute_all_three(dispute_tx())
}

/// The disputer picks the upper bound of the validity range, and the court
/// starts there: it can be pushed to the very end of the answer window. The
/// court then lasts at most `max_court` from that moment.
test the_disputer_can_start_the_court_at_the_end_of_the_window() {
  let late = mock.answered_at() + mock.window - 1
  expect late > dispute_upper()
  dispute_all_three(mock.dispute_tx_at(late))
}

fn finalise_all_four(verdict: Verdict) -> Bool {
  let tx = mock.court_tx_for(verdict)
  and {
    rules.validate_spend(FinaliseByCourt, tx, question_ref(), proposal_policy),
    pspend.validate_end_proposal(
      Some(effect_of(verdict)),
      mock.tally_for(verdict),
      proposal_ref(),
      tx,
    ),
    pmint.validate_finish_proposal(proposal_policy, tx),
    effect_rules.settles(
      proposal_policy,
      policy,
      verdict,
      effect_of(verdict),
      tx,
    ),
  }
}

test compose_finalise_by_court_yes() {
  finalise_all_four(Yes)
}

test compose_finalise_by_court_no() {
  finalise_all_four(No)
}

test compose_finalise_by_court_void() {
  finalise_all_four(Void)
}

test compose_expire_after_a_poll_with_no_winner() {
  let tx = expire_tx()
  and {
    rules.validate_spend(Expire, tx, question_ref(), proposal_policy),
    pspend.validate_end_proposal(
      None,
      mock.no_winner_datum(),
      proposal_ref(),
      tx,
    ),
    pmint.validate_finish_proposal(proposal_policy, tx),
  }
}

test compose_expire_after_a_rejected_draft() {
  let d = draft_datum()
  let base = expire_tx()
  let tx = Transaction {
    ..base,
    inputs: [
      mock.question_input(
        question_ref(),
        mock.disputed_datum(),
        mock.reward + mock.record_ada + 2 * mock.bond,
      ),
      poll_at(proposal_address(), proposal_id(), d),
    ],
    validity_range: interval.after(d.start_time + draft_length),
    redeemers: [
      Pair(Spend(proposal_ref()), as_data(dao.RejectDraft)),
      Pair(Spend(question_ref()), mock.action_data(Expire)),
    ],
  }
  and {
    rules.validate_spend(Expire, tx, question_ref(), proposal_policy),
    pspend.validate_reject_draft(d, proposal_ref(), tx),
    pmint.validate_finish_proposal(proposal_policy, tx),
  }
}

/// A winning poll cannot be closed with no winner: the court's own rules
/// refuse, so the question's expiry path is not open to a poll that has one.
test a_poll_with_a_winner_cannot_be_ended_without_one() {
  let tx = expire_tx()
  !pspend.validate_end_proposal(None, tally_datum(), proposal_ref(), tx)
}
