//// Challenging an answer: one more bond and a freshly minted court poll.

use aiken/interval
use cardano/address
use cardano/assets.{add, from_asset, from_lovelace}
use cardano/transaction.{Input, Output, Transaction}
use contracts_library/dao/types as dao
use standing_answer/mock.{
  answered_at, answered_datum, bond, dispute_tx, disputed_datum, draft_datum,
  draft_length, other_person, policy, proposal_datum, proposal_id,
  proposal_output, proposal_policy, question_input, question_output,
  question_ref, record_ada, ref, reward, tally_length, terms, voting_length,
  window,
}
use standing_answer/rules
use standing_answer/types.{AnswerDatum, Dispute, Disputed, No, Yes}

fn do_dispute(tx: Transaction) -> Bool {
  rules.validate_spend(Dispute, tx, question_ref(), proposal_policy)
}

/// The dispute transaction with the poll output replaced.
fn with_poll(poll: Output) -> Transaction {
  let tx = dispute_tx()
  expect [cont, _, stake] = tx.outputs
  Transaction { ..tx, outputs: [cont, poll, stake] }
}

fn with_poll_datum(datum: dao.ProposalDatum) -> Transaction {
  with_poll(proposal_output(datum))
}

fn with_continuation(datum: AnswerDatum, lovelace: Int) -> Transaction {
  let tx = dispute_tx()
  expect [_, poll, stake] = tx.outputs
  Transaction { ..tx, outputs: [question_output(datum, lovelace), poll, stake] }
}

fn state_of(
  answer: types.Verdict,
  answerer: address.Address,
  disputer: address.Address,
  at: Int,
  evidence: ByteArray,
  id: ByteArray,
) -> AnswerDatum {
  AnswerDatum {
    ..disputed_datum(),
    state: Disputed {
      answer,
      answerer,
      disputer,
      at,
      evidence_url: evidence,
      proposal_id: id,
    },
  }
}

fn full() -> Int {
  reward + record_ada + 2 * bond
}

// ---------------------------------------------------------------- baseline

test dispute_works() {
  do_dispute(dispute_tx())
}

test dispute_one_millisecond_before_the_window_ends_works() {
  let tx = dispute_tx()
  do_dispute(
    Transaction {
      ..tx,
      validity_range: interval.between(
        answered_at() + 1000,
        answered_at() + window - 1,
      ),
    },
  )
}

test dispute_found_by_token_not_by_position() {
  let tx = dispute_tx()
  expect [cont, poll, stake] = tx.outputs
  do_dispute(Transaction { ..tx, outputs: [stake, poll, cont] })
}

// ------------------------------------------------------------------ timing

test late_dispute_fails() fail {
  let tx = dispute_tx()
  do_dispute(
    Transaction {
      ..tx,
      validity_range: interval.between(
        answered_at() + 1000,
        answered_at() + window,
      ),
    },
  )
}

test dispute_without_an_upper_bound_fails() fail {
  let tx = dispute_tx()
  do_dispute(
    Transaction { ..tx, validity_range: interval.after(answered_at() + 1000) },
  )
}

// -------------------------------------------------------------- the state

test dispute_of_an_open_question_fails() fail {
  let tx = dispute_tx()
  do_dispute(
    Transaction {
      ..tx,
      inputs: [
        question_input(
          question_ref(),
          mock.open_datum(),
          reward + record_ada + bond,
        ),
      ],
    },
  )
}

test dispute_of_a_disputed_question_fails() fail {
  let tx = dispute_tx()
  do_dispute(
    Transaction {
      ..tx,
      inputs: [question_input(question_ref(), disputed_datum(), full())],
    },
  )
}

test dispute_changing_the_answer_fails() fail {
  do_dispute(
    with_continuation(
      state_of(
        No,
        mock.answerer(),
        other_person(),
        answered_at(),
        "https://example.org/evidence/1",
        proposal_id(),
      ),
      full(),
    ),
  )
}

test dispute_changing_the_answerer_fails() fail {
  do_dispute(
    with_continuation(
      state_of(
        Yes,
        other_person(),
        other_person(),
        answered_at(),
        "https://example.org/evidence/1",
        proposal_id(),
      ),
      full(),
    ),
  )
}

test dispute_changing_the_answer_time_fails() fail {
  do_dispute(
    with_continuation(
      state_of(
        Yes,
        mock.answerer(),
        other_person(),
        answered_at() + 1,
        "https://example.org/evidence/1",
        proposal_id(),
      ),
      full(),
    ),
  )
}

test dispute_changing_the_evidence_fails() fail {
  do_dispute(
    with_continuation(
      state_of(
        Yes,
        mock.answerer(),
        other_person(),
        answered_at(),
        "other",
        proposal_id(),
      ),
      full(),
    ),
  )
}

test dispute_recording_another_poll_fails() fail {
  do_dispute(
    with_continuation(
      state_of(
        Yes,
        mock.answerer(),
        other_person(),
        answered_at(),
        "https://example.org/evidence/1",
        "another poll",
      ),
      full(),
    ),
  )
}

test dispute_by_an_unpayable_address_fails() fail {
  let nobody = address.Address {
    payment_credential: address.VerificationKey(#""),
    stake_credential: None,
  }
  do_dispute(
    with_continuation(
      state_of(
        Yes,
        mock.answerer(),
        nobody,
        answered_at(),
        "https://example.org/evidence/1",
        proposal_id(),
      ),
      full(),
    ),
  )
}

test dispute_by_a_pointer_address_fails() fail {
  let pointed = address.Address {
    payment_credential: address.VerificationKey(
      #"03030303030303030303030303030303030303030303030303030303",
    ),
    stake_credential: Some(
      address.Pointer {
        slot_number: 1,
        transaction_index: 1,
        certificate_index: 1,
      },
    ),
  }
  do_dispute(
    with_continuation(
      state_of(
        Yes,
        mock.answerer(),
        pointed,
        answered_at(),
        "https://example.org/evidence/1",
        proposal_id(),
      ),
      full(),
    ),
  )
}

// -------------------------------------------------------------- the bond

test dispute_with_too_small_a_bond_fails() fail {
  do_dispute(with_continuation(disputed_datum(), full() - 1))
}

test dispute_with_too_big_a_bond_fails() fail {
  do_dispute(with_continuation(disputed_datum(), full() + 1))
}

test dispute_with_a_dust_token_fails() fail {
  let tx = dispute_tx()
  expect [cont, poll, stake] = tx.outputs
  do_dispute(
    Transaction {
      ..tx,
      outputs: [
        Output { ..cont, value: cont.value |> add(#"dd", "dust", 1) },
        poll,
        stake,
      ],
    },
  )
}

test dispute_moving_the_question_fails() fail {
  let tx = dispute_tx()
  expect [cont, poll, stake] = tx.outputs
  do_dispute(
    Transaction {
      ..tx,
      outputs: [Output { ..cont, address: other_person() }, poll, stake],
    },
  )
}

// --------------------------------------------------------------- the poll

test dispute_without_minting_a_poll_fails() fail {
  do_dispute(Transaction { ..dispute_tx(), mint: from_asset("", "", 0) })
}

test dispute_minting_two_polls_fails() fail {
  do_dispute(
    Transaction {
      ..dispute_tx(),
      mint: assets.merge(
        from_asset(proposal_policy, proposal_id(), 1),
        from_asset(proposal_policy, "second", 1),
      ),
    },
  )
}

test dispute_minting_two_of_one_poll_fails() fail {
  do_dispute(
    Transaction {
      ..dispute_tx(),
      mint: from_asset(proposal_policy, proposal_id(), 2),
    },
  )
}

test dispute_with_a_poll_minted_under_another_policy_fails() fail {
  do_dispute(
    Transaction { ..dispute_tx(), mint: from_asset(policy, proposal_id(), 1) },
  )
}

test dispute_without_a_poll_output_fails() fail {
  let tx = dispute_tx()
  expect [cont, _, stake] = tx.outputs
  do_dispute(Transaction { ..tx, outputs: [cont, stake] })
}

/// A poll behind a stake credential of the disputer's choosing would not be
/// found by anything that lists polls at the court's address.
test dispute_with_the_poll_behind_a_stake_credential_fails() fail {
  do_dispute(
    with_poll(
      Output {
        ..proposal_output(draft_datum()),
        address: address.from_script(proposal_policy)
          |> address.with_delegation_key(
              #"03030303030303030303030303030303030303030303030303030303",
            ),
      },
    ),
  )
}

test dispute_with_the_poll_at_another_address_fails() fail {
  do_dispute(
    with_poll(
      Output {
        ..proposal_output(draft_datum()),
        address: address.from_script(policy),
      },
    ),
  )
}

test dispute_with_the_poll_at_a_key_address_fails() fail {
  do_dispute(
    with_poll(
      Output { ..proposal_output(draft_datum()), address: other_person() },
    ),
  )
}

test dispute_with_a_reference_script_in_the_poll_fails() fail {
  do_dispute(
    with_poll(
      Output {
        ..proposal_output(draft_datum()),
        reference_script: Some(policy),
      },
    ),
  )
}

test dispute_with_a_dust_token_in_the_poll_fails() fail {
  let poll = proposal_output(draft_datum())
  do_dispute(
    with_poll(Output { ..poll, value: poll.value |> add(#"dd", "dust", 1) }),
  )
}

test dispute_with_much_lovelace_in_the_poll_fails() fail {
  do_dispute(
    with_poll(
      Output {
        ..proposal_output(draft_datum()),
        value: from_lovelace(rules.max_proposal_ada + 1)
          |> add(proposal_policy, proposal_id(), 1),
      },
    ),
  )
}

test dispute_with_the_most_lovelace_allowed_in_the_poll_works() {
  do_dispute(
    with_poll(
      Output {
        ..proposal_output(draft_datum()),
        value: from_lovelace(rules.max_proposal_ada)
          |> add(proposal_policy, proposal_id(), 1),
      },
    ),
  )
}

test dispute_wrong_results_order_fails() fail {
  let t = terms()
  do_dispute(
    with_poll_datum(
      dao.ProposalDatum {
        ..draft_datum(),
        results: [t.effect_no, t.effect_yes, t.effect_void],
      },
    ),
  )
}

test dispute_results_repeating_an_effect_fails() fail {
  let t = terms()
  do_dispute(
    with_poll_datum(
      dao.ProposalDatum {
        ..draft_datum(),
        results: [t.effect_yes, t.effect_yes, t.effect_void],
      },
    ),
  )
}

test dispute_results_with_a_foreign_effect_fails() fail {
  let t = terms()
  do_dispute(
    with_poll_datum(
      dao.ProposalDatum {
        ..draft_datum(),
        results: [
          t.effect_yes,
          t.effect_no,
          #"abababababababababababababababababababababababababababab",
        ],
      },
    ),
  )
}

test dispute_results_missing_one_effect_fails() fail {
  let t = terms()
  do_dispute(
    with_poll_datum(
      dao.ProposalDatum {
        ..draft_datum(),
        results: [t.effect_yes, t.effect_no],
      },
    ),
  )
}

test dispute_results_with_an_extra_effect_fails() fail {
  let t = terms()
  do_dispute(
    with_poll_datum(
      dao.ProposalDatum {
        ..draft_datum(),
        results: [t.effect_yes, t.effect_no, t.effect_void, t.effect_void],
      },
    ),
  )
}

test dispute_poll_below_the_accept_stake_fails() fail {
  do_dispute(with_poll_datum(proposal_datum(dao.Draft { cosigning_stake: 99 })))
}

test dispute_poll_at_the_accept_stake_works() {
  do_dispute(
    with_poll_datum(proposal_datum(dao.Draft { cosigning_stake: 100 })),
  )
}

test dispute_poll_already_voting_fails() fail {
  do_dispute(with_poll_datum(proposal_datum(dao.Voting)))
}

fn with_timing(draft: Int, voting: Int, tally: Int) -> Bool {
  do_dispute(
    with_poll_datum(
      dao.ProposalDatum {
        ..draft_datum(),
        timing_config: dao.ProposalTimingConfig {
          draft_length: draft,
          voting_length: voting,
          tally_length: tally,
        },
      },
    ),
  )
}

test dispute_court_as_long_as_allowed_works() {
  with_timing(
    draft_length,
    voting_length,
    terms().max_court - draft_length - voting_length,
  )
}

test dispute_court_longer_than_allowed_fails() fail {
  with_timing(
    draft_length,
    voting_length,
    terms().max_court - draft_length - voting_length + 1,
  )
}

test dispute_court_with_no_draft_phase_fails() fail {
  with_timing(0, voting_length, tally_length)
}

test dispute_court_with_no_voting_phase_fails() fail {
  with_timing(draft_length, 0, tally_length)
}

test dispute_court_with_no_tally_phase_fails() fail {
  with_timing(draft_length, voting_length, 0)
}

test dispute_court_with_a_negative_phase_fails() fail {
  with_timing(draft_length + 1000, voting_length, -1000)
}

// --------------------------------------------------------- one per question

test two_questions_one_proposal_fails() fail {
  let tx = dispute_tx()
  expect [first] = tx.inputs
  do_dispute(
    Transaction {
      ..tx,
      inputs: [
        first,
        question_input(
          ref(2),
          answered_datum(answered_at()),
          reward + record_ada + bond,
        ),
      ],
    },
  )
}

test dispute_of_a_fake_question_fails() fail {
  let tx = dispute_tx()
  let fake = Output {
    ..question_output(answered_datum(answered_at()), reward + record_ada + bond),
    value: from_lovelace(reward + record_ada + bond),
  }
  do_dispute(
    Transaction {
      ..tx,
      inputs: [Input { output_reference: question_ref(), output: fake }],
    },
  )
}
