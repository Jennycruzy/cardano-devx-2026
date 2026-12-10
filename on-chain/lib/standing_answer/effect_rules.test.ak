//// The effect scripts: each approves only the settlement of one disputed
//// question, by the poll that just ended in its favour.

use cardano/assets.{from_asset, from_lovelace}
use cardano/transaction.{Output, Spend, Transaction}
use contracts_library/dao/types as dao
use standing_answer/effect_rules.{settles}
use standing_answer/mock.{
  action_data, answerer, as_data, bond, court_final, court_tx_for,
  disputed_datum, effect_of, fee, fee_address, other_person, payout, policy,
  poll_at, proposal_address, proposal_id, proposal_policy, question_input,
  question_output, question_ref, record_ada, ref, reward, tally_datum,
}
use standing_answer/types.{
  AnswerDatum, Expire, Expired, Final, FinaliseByCourt, No, Verdict, Void, Yes,
}

fn run(verdict: Verdict, tx: Transaction) -> Bool {
  settles(proposal_policy, policy, verdict, effect_of(verdict), tx)
}

fn run_yes(tx: Transaction) -> Bool {
  run(Yes, tx)
}

fn full() -> Int {
  reward + record_ada + 2 * bond
}

fn question(datum: AnswerDatum) -> transaction.Input {
  question_input(question_ref(), datum, full())
}

fn poll_closed(id: ByteArray) -> transaction.Input {
  poll_at(proposal_address(), id, tally_datum())
}

test each_effect_settles_its_own_verdict() {
  run(Yes, court_tx_for(Yes)) && run(No, court_tx_for(No)) && run(
    Void,
    court_tx_for(Void),
  )
}

test losing_effect_does_not_run() fail {
  // The poll was won by the Yes effect, yet the question is recorded with the
  // No verdict, so only the winner check can stop the No effect.
  let tx = court_tx_for(No)
  run(
    No,
    Transaction {
      ..tx,
      redeemers: [
        Pair(
          Spend(mock.proposal_ref()),
          as_data(dao.EndProposal { winner: Some(effect_of(Yes)) }),
        ),
        Pair(Spend(question_ref()), action_data(FinaliseByCourt)),
      ],
    },
  )
}

test effect_of_the_wrong_outcome_fails() fail {
  // Its own poll won, but the question is recorded with another verdict.
  settles(proposal_policy, policy, No, effect_of(Yes), court_tx_for(Yes))
}

test effect_with_a_poll_ended_without_winner_fails() fail {
  run_yes(
    Transaction {
      ..court_tx_for(Yes),
      redeemers: [
        Pair(
          Spend(mock.proposal_ref()),
          as_data(dao.EndProposal { winner: None }),
        ),
        Pair(Spend(question_ref()), action_data(FinaliseByCourt)),
      ],
    },
  )
}

test end_proposal_without_question_fails() fail {
  // The poll ends and the effect runs, but no question is settled with it.
  let tx = court_tx_for(Yes)
  expect [_, poll] = tx.inputs
  run_yes(Transaction { ..tx, inputs: [poll], outputs: [] })
}

test rogue_poll_effect_fails() fail {
  // A different poll ends in favour of this effect while a question that
  // belongs to another poll is spent.
  let tx = court_tx_for(Yes)
  run_yes(
    Transaction {
      ..tx,
      inputs: [question(disputed_datum()), poll_closed("rogue poll")],
      mint: from_asset(proposal_policy, "rogue poll", -1),
    },
  )
}

test effect_without_burning_the_poll_fails() fail {
  run_yes(Transaction { ..court_tx_for(Yes), mint: from_asset("", "", 0) })
}

test fake_question_utxo_fails() fail {
  // Same address and datum as a real question, but no question token.
  let tx = court_tx_for(Yes)
  expect [_, poll] = tx.inputs
  let fake = Output {
    ..question_output(disputed_datum(), full()),
    value: from_lovelace(full()),
  }
  run_yes(
    Transaction {
      ..tx,
      inputs: [
        transaction.Input { output_reference: question_ref(), output: fake },
        poll,
      ],
    },
  )
}

test two_questions_one_poll_fails() fail {
  let tx = court_tx_for(Yes)
  expect [first, poll] = tx.inputs
  run_yes(
    Transaction {
      ..tx,
      inputs: [first, question_input(ref(2), disputed_datum(), full()), poll],
    },
  )
}

test effect_settling_an_answered_question_fails() fail {
  let tx = court_tx_for(Yes)
  expect [_, poll] = tx.inputs
  run_yes(
    Transaction {
      ..tx,
      inputs: [question(mock.answered_datum(mock.answered_at())), poll],
    },
  )
}

test effect_with_a_question_not_settled_by_court_fails() fail {
  run_yes(
    Transaction {
      ..court_tx_for(Yes),
      redeemers: [
        Pair(
          Spend(mock.proposal_ref()),
          as_data(dao.EndProposal { winner: Some(effect_of(Yes)) }),
        ),
        Pair(Spend(question_ref()), action_data(Expire)),
      ],
    },
  )
}

test effect_continuation_recorded_as_expired_fails() fail {
  run_yes(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        question_output(
          AnswerDatum {
            ..court_final(Yes),
            state: Final { answer: Yes, evidence_url: "e", how: Expired },
          },
          record_ada,
        ),
        payout(answerer(), 2 * bond + reward - fee),
        payout(fee_address(), fee),
      ],
    },
  )
}

test effect_continuation_with_another_verdict_fails() fail {
  run_yes(
    Transaction {
      ..court_tx_for(Yes),
      outputs: [
        question_output(court_final(No), record_ada),
        payout(answerer(), 2 * bond + reward - fee),
        payout(fee_address(), fee),
      ],
    },
  )
}

test effect_continuation_at_another_address_fails() fail {
  let tx = court_tx_for(Yes)
  expect [record, a, b] = tx.outputs
  run_yes(
    Transaction {
      ..tx,
      outputs: [Output { ..record, address: other_person() }, a, b],
    },
  )
}

test effect_without_a_continuation_fails() fail {
  run_yes(Transaction { ..court_tx_for(Yes), outputs: [] })
}

test effect_with_the_poll_behind_another_script_fails() fail {
  let tx = court_tx_for(Yes)
  run_yes(
    Transaction {
      ..tx,
      inputs: [
        question(disputed_datum()),
        poll_at(mock.imposter_address(), proposal_id(), tally_datum()),
      ],
    },
  )
}

test effect_with_two_polls_ending_fails() fail {
  let tx = court_tx_for(Yes)
  expect [q, poll] = tx.inputs
  run_yes(
    Transaction {
      ..tx,
      inputs: [
        q,
        poll,
        transaction.Input {
          ..poll_closed("second poll"),
          output_reference: ref(8),
        },
      ],
      redeemers: [
        Pair(
          Spend(mock.proposal_ref()),
          as_data(dao.EndProposal { winner: Some(effect_of(Yes)) }),
        ),
        Pair(
          Spend(ref(8)),
          as_data(dao.EndProposal { winner: Some(effect_of(Yes)) }),
        ),
        Pair(Spend(question_ref()), action_data(FinaliseByCourt)),
      ],
    },
  )
}

test effect_found_question_by_token_not_by_position() {
  let tx = court_tx_for(Yes)
  expect [record, a, b] = tx.outputs
  run_yes(Transaction { ..tx, outputs: [b, a, record] })
}
