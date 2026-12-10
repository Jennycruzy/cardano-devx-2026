//// Settling a disputed question: by the court's verdict, or by expiry when
//// the court reaches no verdict.

use cardano/address
use cardano/assets.{add, from_asset}
use cardano/transaction.{Output, Transaction}
use contracts_library/dao/types as dao
use standing_answer/mock.{
  answerer, bond, court_final, court_outputs, court_tx_for, disputed_datum,
  effect_of, expire_tx, expired_final, fee, fee_address, other_person, payout,
  poll_at, proposal_address, proposal_id, proposal_policy, question_input,
  question_output, question_ref, record_ada, ref, requester, reward,
  sink_address, tally_datum, terms, with_tag,
}
use standing_answer/rules
use standing_answer/types.{
  Expire, FinaliseByCourt, FinaliseUnchallenged, No, Void, Yes,
}

fn settle(tx: Transaction) -> Bool {
  rules.validate_spend(FinaliseByCourt, tx, question_ref(), proposal_policy)
}

fn expire(tx: Transaction) -> Bool {
  rules.validate_spend(Expire, tx, question_ref(), proposal_policy)
}

fn won(verdict: types.Verdict) -> dao.ProposalRedeemer {
  dao.EndProposal { winner: Some(effect_of(verdict)) }
}

fn paid_outputs() -> List<Output> {
  court_outputs(Yes, answerer())
}

// ---------------------------------------------------------------- verdicts

test court_confirms_the_answer_and_pays_the_answerer() {
  settle(court_tx_for(Yes))
}

test court_overturns_the_answer_and_pays_the_disputer() {
  settle(court_tx_for(No))
}

test court_void_verdict_pays_the_disputer() {
  settle(court_tx_for(Void))
}

test court_overturn_paying_the_answerer_fails() fail {
  let tx = court_tx_for(No)
  settle(Transaction { ..tx, outputs: court_outputs(No, answerer()) })
}

test court_confirmation_paying_the_disputer_fails() fail {
  let tx = court_tx_for(Yes)
  settle(Transaction { ..tx, outputs: court_outputs(Yes, other_person()) })
}

test court_with_the_final_answer_not_the_verdict_fails() fail {
  let tx = court_tx_for(No)
  settle(
    Transaction {
      ..tx,
      outputs: [
        question_output(court_final(Yes), record_ada),
        payout(other_person(), 2 * bond + reward - fee),
        payout(fee_address(), fee),
      ],
    },
  )
}

test court_final_recorded_as_expired_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        question_output(expired_final(), record_ada),
        payout(answerer(), 2 * bond + reward - fee),
        payout(fee_address(), fee),
      ],
    },
  )
}

// ----------------------------------------------------------------- the poll

test finalise_other_poll_fails() fail {
  // The poll that ends carries another token than the one the question names.
  settle(
    Transaction {
      ..court_tx_for(Yes),
      inputs: [
        question_input(
          question_ref(),
          disputed_datum(),
          reward + record_ada + 2 * bond,
        ),
        poll_at(proposal_address(), "another poll", tally_datum()),
      ],
    },
  )
}

test finalise_with_the_poll_behind_another_script_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      inputs: [
        question_input(
          question_ref(),
          disputed_datum(),
          reward + record_ada + 2 * bond,
        ),
        poll_at(address.from_script(mock.policy), proposal_id, tally_datum()),
      ],
    },
  )
}

test finalise_with_the_poll_not_ending_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      redeemers: [
        Pair(
          transaction.Spend(mock.proposal_ref()),
          mock.as_data(dao.TallyVotes),
        ),
        Pair(
          transaction.Spend(question_ref()),
          mock.action_data(FinaliseByCourt),
        ),
      ],
    },
  )
}

test finalise_with_a_poll_closed_without_a_winner_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      redeemers: [
        Pair(
          transaction.Spend(mock.proposal_ref()),
          mock.as_data(dao.EndProposal { winner: None }),
        ),
        Pair(
          transaction.Spend(question_ref()),
          mock.action_data(FinaliseByCourt),
        ),
      ],
    },
  )
}

test finalise_with_a_rejected_draft_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      redeemers: [
        Pair(
          transaction.Spend(mock.proposal_ref()),
          mock.as_data(dao.RejectDraft),
        ),
        Pair(
          transaction.Spend(question_ref()),
          mock.action_data(FinaliseByCourt),
        ),
      ],
    },
  )
}

test finalise_with_a_winner_that_is_no_effect_of_the_question_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      redeemers: [
        Pair(
          transaction.Spend(mock.proposal_ref()),
          mock.as_data(
            dao.EndProposal {
              winner: Some(
                #"abababababababababababababababababababababababababababab",
              ),
            },
          ),
        ),
        Pair(
          transaction.Spend(question_ref()),
          mock.action_data(FinaliseByCourt),
        ),
      ],
    },
  )
}

test finalise_without_burning_the_poll_fails() fail {
  settle(Transaction { ..court_tx_for(Yes), mint: from_asset("", "", 0) })
}

test finalise_burning_another_poll_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      mint: from_asset(proposal_policy, "another poll", -1),
    },
  )
}

test finalise_without_any_poll_input_fails() fail {
  let tx = court_tx_for(Yes)
  expect [question, _] = tx.inputs
  settle(Transaction { ..tx, inputs: [question] })
}

// ------------------------------------------------------------- the payouts

test court_paying_the_winner_less_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        question_output(court_final(Yes), record_ada),
        payout(answerer(), 2 * bond + reward - fee - 1),
        payout(fee_address(), fee),
      ],
    },
  )
}

test court_without_the_fee_payout_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        question_output(court_final(Yes), record_ada),
        payout(answerer(), 2 * bond + reward - fee),
      ],
    },
  )
}

test court_payouts_tagged_for_another_question_fail() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        question_output(court_final(Yes), record_ada),
        with_tag(payout(answerer(), 2 * bond + reward - fee), "other"),
        with_tag(payout(fee_address(), fee), "other"),
      ],
    },
  )
}

test court_record_topped_up_works() {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        question_output(court_final(Yes), record_ada + 1_000_000),
        payout(answerer(), 2 * bond + reward - fee),
        payout(fee_address(), fee),
      ],
    },
  )
}

test court_record_below_record_ada_fails() fail {
  settle(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        question_output(court_final(Yes), record_ada - 1),
        payout(answerer(), 2 * bond + reward - fee),
        payout(fee_address(), fee),
      ],
    },
  )
}

test court_record_with_a_dust_token_fails() fail {
  let record = question_output(court_final(Yes), record_ada)
  settle(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        Output { ..record, value: record.value |> add(#"dd", "dust", 1) },
        payout(answerer(), 2 * bond + reward - fee),
        payout(fee_address(), fee),
      ],
    },
  )
}

test court_record_at_another_address_fails() fail {
  let record = question_output(court_final(Yes), record_ada)
  settle(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        Output { ..record, address: other_person() },
        payout(answerer(), 2 * bond + reward - fee),
        payout(fee_address(), fee),
      ],
    },
  )
}

test court_found_by_token_not_by_position() {
  let tx = court_tx_for(Yes)
  expect [record, a, b] = tx.outputs
  settle(Transaction { ..tx, outputs: [b, a, record] })
}

test two_questions_settled_by_one_poll_fail() fail {
  let tx = court_tx_for(Yes)
  expect [first, poll] = tx.inputs
  settle(
    Transaction {
      ..tx,
      inputs: [
        first,
        question_input(ref(2), disputed_datum(), reward + record_ada + 2 * bond),
        poll,
      ],
    },
  )
}

test settling_an_answered_question_by_court_fails() fail {
  let tx = court_tx_for(Yes)
  expect [_, poll] = tx.inputs
  settle(
    Transaction {
      ..tx,
      inputs: [
        question_input(
          question_ref(),
          mock.answered_datum(mock.answered_at()),
          reward + record_ada + 2 * bond,
        ),
        poll,
      ],
    },
  )
}

// ------------------------------------------------------------------ expiry

test expire_after_no_winner_works() {
  expire(expire_tx())
}

test expire_after_reject_draft_works() {
  expire(
    Transaction {
      ..expire_tx(),
      redeemers: [
        Pair(
          transaction.Spend(mock.proposal_ref()),
          mock.as_data(dao.RejectDraft),
        ),
        Pair(transaction.Spend(question_ref()), mock.action_data(Expire)),
      ],
    },
  )
}

test expire_burns_both_bonds() {
  // Both bonds reach the sink and nobody involved is paid.
  let tx = expire_tx()
  expire(tx) && rules.paid_to(tx.outputs, sink_address(), mock.name()) == 2 * bond && rules.paid_to(
    tx.outputs,
    answerer(),
    mock.name(),
  ) == 0 && rules.paid_to(tx.outputs, other_person(), mock.name()) == 0
}

test expire_with_winning_poll_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      redeemers: [
        Pair(transaction.Spend(mock.proposal_ref()), mock.as_data(won(Yes))),
        Pair(transaction.Spend(question_ref()), mock.action_data(Expire)),
      ],
    },
  )
}

test expire_with_a_poll_that_is_still_running_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      redeemers: [
        Pair(
          transaction.Spend(mock.proposal_ref()),
          mock.as_data(dao.TallyVotes),
        ),
        Pair(transaction.Spend(question_ref()), mock.action_data(Expire)),
      ],
    },
  )
}

test expire_with_a_poll_moving_to_voting_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      redeemers: [
        Pair(
          transaction.Spend(mock.proposal_ref()),
          mock.as_data(dao.AcceptDraft),
        ),
        Pair(transaction.Spend(question_ref()), mock.action_data(Expire)),
      ],
    },
  )
}

test expire_without_burning_the_poll_fails() fail {
  expire(Transaction { ..expire_tx(), mint: from_asset("", "", 0) })
}

test expire_with_another_poll_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      inputs: [
        question_input(
          question_ref(),
          disputed_datum(),
          reward + record_ada + 2 * bond,
        ),
        poll_at(proposal_address(), "another poll", tally_datum()),
      ],
    },
  )
}

test expire_with_the_poll_behind_another_script_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      inputs: [
        question_input(
          question_ref(),
          disputed_datum(),
          reward + record_ada + 2 * bond,
        ),
        poll_at(address.from_script(mock.policy), proposal_id, tally_datum()),
      ],
    },
  )
}

test expire_recording_an_answer_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(court_final(Yes), record_ada),
        payout(sink_address(), 2 * bond),
        payout(requester(), reward),
      ],
    },
  )
}

test expire_recording_a_court_verdict_of_void_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(court_final(Void), record_ada),
        payout(sink_address(), 2 * bond),
        payout(requester(), reward),
      ],
    },
  )
}

test expire_paying_the_bonds_to_the_answerer_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(expired_final(), record_ada),
        payout(answerer(), 2 * bond),
        payout(requester(), reward),
      ],
    },
  )
}

test expire_paying_the_bonds_to_the_disputer_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(expired_final(), record_ada),
        payout(other_person(), 2 * bond),
        payout(requester(), reward),
      ],
    },
  )
}

test expire_paying_the_sink_less_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(expired_final(), record_ada),
        payout(sink_address(), 2 * bond - 1),
        payout(requester(), reward),
      ],
    },
  )
}

test expire_paying_the_requester_less_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(expired_final(), record_ada),
        payout(sink_address(), 2 * bond),
        payout(requester(), reward - 1),
      ],
    },
  )
}

test expire_not_returning_the_reward_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(expired_final(), record_ada),
        payout(sink_address(), 2 * bond),
      ],
    },
  )
}

test expire_payouts_tagged_for_another_question_fail() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(expired_final(), record_ada),
        with_tag(payout(sink_address(), 2 * bond), "other"),
        payout(requester(), reward),
      ],
    },
  )
}

test expire_record_below_record_ada_fails() fail {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(expired_final(), record_ada - 1),
        payout(sink_address(), 2 * bond),
        payout(requester(), reward),
      ],
    },
  )
}

test expire_record_topped_up_works() {
  expire(
    Transaction {
      ..expire_tx(),
      outputs: [
        question_output(expired_final(), record_ada + 500_000),
        payout(sink_address(), 2 * bond),
        payout(requester(), reward),
      ],
    },
  )
}

test expire_with_the_sink_as_requester_needs_one_combined_payout() {
  let same = types.Terms { ..terms(), sink_address: requester() }
  let datum = types.AnswerDatum { ..disputed_datum(), terms: same }
  let final = types.AnswerDatum { ..expired_final(), terms: same }
  let tx = expire_tx()
  expect [_, poll] = tx.inputs
  expire(
    Transaction {
      ..tx,
      inputs: [
        question_input(question_ref(), datum, reward + record_ada + 2 * bond),
        poll,
      ],
      outputs: [
        question_output(final, record_ada),
        payout(requester(), 2 * bond + reward),
      ],
    },
  )
}

test expire_with_the_sink_as_requester_paid_only_the_reward_fails() fail {
  let same = types.Terms { ..terms(), sink_address: requester() }
  let datum = types.AnswerDatum { ..disputed_datum(), terms: same }
  let final = types.AnswerDatum { ..expired_final(), terms: same }
  let tx = expire_tx()
  expect [_, poll] = tx.inputs
  expire(
    Transaction {
      ..tx,
      inputs: [
        question_input(question_ref(), datum, reward + record_ada + 2 * bond),
        poll,
      ],
      outputs: [question_output(final, record_ada), payout(requester(), reward)],
    },
  )
}

test two_questions_expired_by_one_poll_fail() fail {
  let tx = expire_tx()
  expect [first, poll] = tx.inputs
  expire(
    Transaction {
      ..tx,
      inputs: [
        first,
        question_input(ref(2), disputed_datum(), reward + record_ada + 2 * bond),
        poll,
      ],
    },
  )
}

test expire_found_by_token_not_by_position() {
  let tx = expire_tx()
  expect [record, a, b] = tx.outputs
  expire(Transaction { ..tx, outputs: [b, a, record] })
}

test expire_of_an_answered_question_fails() fail {
  let tx = expire_tx()
  expect [_, poll] = tx.inputs
  expire(
    Transaction {
      ..tx,
      inputs: [
        question_input(
          question_ref(),
          mock.answered_datum(mock.answered_at()),
          reward + record_ada + 2 * bond,
        ),
        poll,
      ],
    },
  )
}

test unchallenged_finalise_of_a_disputed_question_fails() fail {
  rules.validate_spend(
    FinaliseUnchallenged,
    Transaction { ..court_tx_for(Yes), outputs: paid_outputs() },
    question_ref(),
    proposal_policy,
  )
}
