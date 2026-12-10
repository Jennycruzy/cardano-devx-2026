//// A failed poll can be closed on its own, without the question. These tests
//// show that and the way out: a disputed question whose poll is gone expires
//// once the court's time and a grace period have passed.

use aiken/collection/list
use aiken/interval
use cardano/address.{Script}
use cardano/assets.{from_asset}
use cardano/transaction.{Spend, Transaction, placeholder}
use contracts_library/dao/proposal/mint as pmint
use contracts_library/dao/proposal/spend as pspend
use contracts_library/dao/types as dao
use standing_answer/mock.{
  as_data, bond, court_outputs, draft_datum, draft_length, expire_outputs,
  orphan_ready, orphan_tx, other_person, poll_at, proposal_address,
  proposal_datum, proposal_id, proposal_policy, proposal_ref, question_ref,
  record_ada, reward, tally_length, voting_length,
}
use standing_answer/rules
use standing_answer/types.{
  CancelAsk, Expire, FinaliseByCourt, FinaliseUnchallenged, Yes,
}

fn no_answer_script_runs(tx: Transaction) -> Bool {
  list.all(
    tx.inputs,
    fn(i) { i.output.address.payment_credential != Script(mock.policy) },
  ) && assets.tokens(tx.mint, mock.policy) == assets.tokens(
    assets.zero,
    mock.policy,
  )
}

// What the court library allows: the poll closes alone.

test a_rejected_draft_closes_without_the_question() {
  let draft = draft_datum()
  let tx = Transaction {
    ..placeholder,
    inputs: [poll_at(proposal_address(), proposal_id(), draft)],
    mint: from_asset(proposal_policy, proposal_id(), -1),
    validity_range: interval.after(draft.start_time + draft_length),
    redeemers: [Pair(Spend(proposal_ref()), as_data(dao.RejectDraft))],
  }
  pspend.validate_reject_draft(draft, proposal_ref(), tx) && pmint.validate_finish_proposal(
    proposal_policy,
    tx,
  ) && no_answer_script_runs(tx)
}

fn ended_without_winner(votes: List<Int>) -> Bool {
  let d = proposal_datum(dao.Tally { votes })
  let tally_end = d.start_time + draft_length + voting_length + tally_length
  let tx = Transaction {
    ..placeholder,
    inputs: [poll_at(proposal_address(), proposal_id(), d)],
    mint: from_asset(proposal_policy, proposal_id(), -1),
    validity_range: interval.after(tally_end),
    redeemers: [
      Pair(Spend(proposal_ref()), as_data(dao.EndProposal { winner: None })),
    ],
  }
  pspend.validate_end_proposal(None, d, proposal_ref(), tx) && pmint.validate_finish_proposal(
    proposal_policy,
    tx,
  ) && no_answer_script_runs(tx)
}

test a_poll_without_votes_closes_without_the_question() {
  ended_without_winner([0, 0, 0])
}

test a_tied_poll_closes_without_the_question() {
  ended_without_winner([200, 200, 0])
}

test a_poll_below_the_execute_threshold_closes_without_the_question() {
  ended_without_winner([149, 0, 0])
}

// Our side: the question settles anyway.

fn expire(tx: Transaction) -> Bool {
  rules.validate_spend(Expire, tx, question_ref(), proposal_policy)
}

test orphan_expires_once_overdue() {
  expire(orphan_tx(orphan_ready()))
}

test orphan_expires_long_after_overdue() {
  expire(orphan_tx(orphan_ready() + 1_000_000_000))
}

test orphan_does_not_expire_one_ms_early() fail {
  expire(orphan_tx(orphan_ready() - 1))
}

test orphan_does_not_expire_without_a_lower_bound() fail {
  expire(
    Transaction {
      ..orphan_tx(orphan_ready()),
      validity_range: interval.before(orphan_ready() + 600_000),
    },
  )
}

test orphan_pays_the_bonds_to_the_sink_and_the_reward_back() {
  let tx = orphan_tx(orphan_ready())
  expire(tx) && rules.paid_to(tx.outputs, mock.sink_address(), mock.name()) == 2 * bond && rules.paid_to(
    tx.outputs,
    mock.requester(),
    mock.name(),
  ) == reward
}

test orphan_cannot_keep_the_bonds_for_the_disputer() fail {
  expire(
    Transaction {
      ..orphan_tx(orphan_ready()),
      outputs: [
        mock.question_output(mock.expired_final(), record_ada),
        mock.with_tag(mock.payout(other_person(), 2 * bond), mock.name()),
        mock.with_tag(mock.payout(mock.requester(), reward), mock.name()),
      ],
    },
  )
}

test orphan_cannot_record_a_verdict() fail {
  expire(
    Transaction {
      ..orphan_tx(orphan_ready()),
      outputs: [
        mock.question_output(mock.court_final(Yes), record_ada),
        ..list.drop(expire_outputs(), 1)
      ],
    },
  )
}

test orphan_cannot_finalise_by_court() fail {
  rules.validate_spend(
    FinaliseByCourt,
    Transaction {
      ..orphan_tx(orphan_ready()),
      outputs: court_outputs(Yes, mock.answerer()),
    },
    question_ref(),
    proposal_policy,
  )
}

test orphan_cannot_finalise_unchallenged() fail {
  rules.validate_spend(
    FinaliseUnchallenged,
    Transaction {
      ..orphan_tx(orphan_ready()),
      outputs: mock.finalise_tx().outputs,
    },
    question_ref(),
    proposal_policy,
  )
}

test orphan_cannot_be_cancelled() fail {
  rules.validate_spend(
    CancelAsk,
    Transaction {
      ..orphan_tx(orphan_ready()),
      mint: from_asset(mock.policy, mock.name(), -1),
      extra_signatories: [
        #"01010101010101010101010101010101010101010101010101010101",
      ],
      outputs: [mock.payout(mock.requester(), reward + record_ada + 2 * bond)],
    },
    question_ref(),
    proposal_policy,
  )
}

/// Overdue does not let a live poll with a winner be skipped: while the poll
/// is still in the transaction, only the proof path applies.
test overdue_with_a_winning_poll_still_cannot_expire() fail {
  expire(
    Transaction {
      ..mock.court_tx(
        dao.EndProposal { winner: Some(mock.effect_of(Yes)) },
        Expire,
        mock.tally_poll(),
        expire_outputs(),
      ),
      validity_range: interval.after(orphan_ready()),
    },
  )
}
