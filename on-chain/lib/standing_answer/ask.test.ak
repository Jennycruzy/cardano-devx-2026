//// Checks made when a question is asked: the terms, the question's numbers
//// and addresses, and the shape of the output.

use cardano/address.{Address, Inline, Pointer, Script, VerificationKey}
use cardano/assets.{add, from_asset, from_lovelace}
use cardano/transaction.{DatumHash, NoDatum, Output, Transaction}
use contracts_library/dao/utils
use standing_answer/mock.{
  answer_by, answer_tx, ask_tx, event_time, name, policy, question,
  question_output, record_ada, reward, seed_ref, settings_policy, settings_token,
  terms,
}
use standing_answer/rules.{max_amount, max_millis, min_record_ada, validate_ask}
use standing_answer/types.{AnswerDatum, Question, Terms}

fn ask_with(q: Question, t: Terms) -> Bool {
  let d = AnswerDatum { question: q, terms: t, state: types.Open }
  validate_ask(
    Transaction {
      ..ask_tx(),
      reference_inputs: [mock.settings_input_with(t)],
      outputs: [question_output(d, q.reward + t.record_ada)],
    },
    policy,
    seed_ref(),
    settings_policy,
    settings_token,
  )
}

fn free() -> Terms {
  Terms { ..terms(), fee_bps: 0 }
}

fn with_terms(t: Terms) -> Bool {
  ask_with(question(), t)
}

fn with_question(q: Question) -> Bool {
  ask_with(q, free())
}

fn key(byte: ByteArray) -> Address {
  address.from_verification_key(byte)
}

const hash28 = #"01010101010101010101010101010101010101010101010101010101"

const hash27 = #"010101010101010101010101010101010101010101010101010101"

const hash29 = #"0101010101010101010101010101010101010101010101010101010101"

// ----------------------------------------------------------------- numbers

test question_baseline_works() {
  with_question(question())
}

test negative_reward_fails() fail {
  with_question(Question { ..question(), reward: -1 })
}

test zero_reward_works() {
  with_question(Question { ..question(), reward: 0 })
}

test reward_above_all_ada_fails() fail {
  with_question(Question { ..question(), reward: max_amount + 1 })
}

test reward_at_all_ada_works() {
  with_question(Question { ..question(), reward: max_amount })
}

test negative_event_time_fails() fail {
  with_question(Question { ..question(), event_time: -1 })
}

test cancel_by_after_the_event_time_fails() fail {
  with_question(Question { ..question(), cancel_by: event_time + 1 })
}

test cancel_by_equal_to_the_event_time_ok() {
  with_question(Question { ..question(), cancel_by: event_time })
}

test negative_cancel_by_fails() fail {
  with_question(Question { ..question(), cancel_by: -1 })
}

test event_time_equal_to_deadline_fails() fail {
  with_question(Question { ..question(), event_time: answer_by })
}

test deadline_at_two_to_the_48_fails() fail {
  with_question(Question { ..question(), answer_by: max_millis })
}

test deadline_just_below_two_to_the_48_works() {
  with_question(Question { ..question(), answer_by: max_millis - 1 })
}

// --------------------------------------------------------------- requester

test requester_with_a_script_credential_works() {
  with_question(
    Question { ..question(), requester: address.from_script(hash28) },
  )
}

test requester_with_an_inline_stake_credential_works() {
  with_question(
    Question {
      ..question(),
      requester: Address {
        payment_credential: VerificationKey(hash28),
        stake_credential: Some(Inline(Script(hash28))),
      },
    },
  )
}

test requester_with_a_short_key_hash_fails() fail {
  with_question(Question { ..question(), requester: key(hash27) })
}

test requester_with_a_long_key_hash_fails() fail {
  with_question(Question { ..question(), requester: key(hash29) })
}

test requester_with_an_empty_key_hash_fails() fail {
  with_question(Question { ..question(), requester: key(#"") })
}

test requester_with_a_wrong_script_hash_fails() fail {
  with_question(
    Question { ..question(), requester: address.from_script(hash29) },
  )
}

test requester_with_a_pointer_stake_part_fails() fail {
  with_question(
    Question {
      ..question(),
      requester: Address {
        payment_credential: VerificationKey(hash28),
        stake_credential: Some(
          Pointer { slot_number: 1, transaction_index: 1, certificate_index: 1 },
        ),
      },
    },
  )
}

test requester_with_a_bad_stake_hash_fails() fail {
  with_question(
    Question {
      ..question(),
      requester: Address {
        payment_credential: VerificationKey(hash28),
        stake_credential: Some(Inline(VerificationKey(hash29))),
      },
    },
  )
}

// ------------------------------------------------------------------- terms

test terms_baseline_works() {
  with_terms(terms())
}

test zero_bond_fails() fail {
  with_terms(Terms { ..terms(), bond: 0 })
}

test negative_bond_in_the_terms_fails() fail {
  with_terms(Terms { ..terms(), bond: -1 })
}

test bond_above_all_ada_fails() fail {
  with_terms(Terms { ..terms(), bond: max_amount + 1 })
}

test zero_window_fails() fail {
  with_terms(Terms { ..terms(), answer_window: 0 })
}

test window_at_two_to_the_48_fails() fail {
  with_terms(Terms { ..terms(), answer_window: max_millis + 1 })
}

test zero_max_court_fails() fail {
  with_terms(Terms { ..terms(), max_court: 0 })
}

test max_court_above_two_to_the_48_fails() fail {
  with_terms(Terms { ..terms(), max_court: max_millis + 1 })
}

test negative_fee_fails() fail {
  // A zero reward keeps the fee at zero, so only the range check can stop it.
  ask_with(
    Question { ..question(), reward: 0 },
    Terms { ..terms(), fee_bps: -1 },
  )
}

test fee_above_a_hundred_percent_fails() fail {
  with_terms(Terms { ..terms(), fee_bps: 10_001 })
}

test fee_of_a_hundred_percent_works() {
  with_terms(Terms { ..terms(), fee_bps: 10_000 })
}

test negative_bet_cap_fails() fail {
  with_terms(Terms { ..terms(), max_bet_per_bond_bps: -1 })
}

test huge_bet_cap_fails() fail {
  with_terms(Terms { ..terms(), max_bet_per_bond_bps: max_amount + 1 })
}

test record_ada_below_the_floor_fails() fail {
  with_terms(Terms { ..terms(), record_ada: min_record_ada - 1 })
}

test record_ada_at_the_floor_works() {
  with_terms(Terms { ..terms(), record_ada: min_record_ada })
}

test record_ada_above_all_ada_fails() fail {
  with_terms(Terms { ..terms(), record_ada: max_amount + 1 })
}

test effect_hash_of_the_wrong_length_fails() fail {
  with_terms(Terms { ..terms(), effect_yes: hash27 })
}

test no_effect_hash_of_the_wrong_length_fails() fail {
  with_terms(Terms { ..terms(), effect_no: hash29 })
}

test void_effect_hash_of_the_wrong_length_fails() fail {
  with_terms(Terms { ..terms(), effect_void: #"" })
}

test yes_and_no_sharing_an_effect_fails() fail {
  with_terms(Terms { ..terms(), effect_no: terms().effect_yes })
}

test yes_and_void_sharing_an_effect_fails() fail {
  with_terms(Terms { ..terms(), effect_void: terms().effect_yes })
}

test no_and_void_sharing_an_effect_fails() fail {
  with_terms(Terms { ..terms(), effect_void: terms().effect_no })
}

test unpayable_fee_address_fails() fail {
  with_terms(Terms { ..terms(), fee_address: key(#"") })
}

test unpayable_sink_address_fails() fail {
  with_terms(Terms { ..terms(), sink_address: key(hash29) })
}

// ---------------------------------------------------------- output shapes

test output_without_a_datum_fails() fail {
  let tx = ask_tx()
  expect [out] = tx.outputs
  validate_ask(
    Transaction { ..tx, outputs: [Output { ..out, datum: NoDatum }] },
    policy,
    seed_ref(),
    settings_policy,
    settings_token,
  )
}

test output_with_a_datum_hash_fails() fail {
  let tx = ask_tx()
  expect [out] = tx.outputs
  validate_ask(
    Transaction { ..tx, outputs: [Output { ..out, datum: DatumHash(#"aa") }] },
    policy,
    seed_ref(),
    settings_policy,
    settings_token,
  )
}

test output_found_by_token_not_by_position() {
  // The question output comes second; the first output is a plain payment.
  let tx = ask_tx()
  expect [out] = tx.outputs
  validate_ask(
    Transaction {
      ..tx,
      outputs: [mock.payout(mock.other_person(), 5_000_000), out],
    },
    policy,
    seed_ref(),
    settings_policy,
    settings_token,
  )
}

test asking_and_answering_another_question_in_one_transaction() {
  // One transaction asks a new question and answers an existing one. Each
  // validator finds its own output by token.
  let ask = ask_tx()
  let ans = answer_tx()
  expect [new_question] = ask.outputs
  expect [answered] = ans.outputs
  let other_seed = mock.ref(7)
  let other_name = types_name(other_seed)
  let new_out = Output {
    ..new_question,
    value: from_lovelace(reward + record_ada) |> add(policy, other_name, 1),
  }
  let tx = Transaction {
    ..ans,
    inputs: [mock.plain_input(other_seed), ..ans.inputs],
    reference_inputs: ask.reference_inputs,
    mint: from_asset(policy, other_name, 1),
    outputs: [new_out, answered],
  }
  let asked = validate_ask(
    tx,
    policy,
    other_seed,
    settings_policy,
    settings_token,
  )
  let answered_ok = rules.validate_spend(
    types.Answer {
      answer: types.Yes,
      answerer: mock.answerer(),
      evidence_url: "https://example.org/evidence/1",
    },
    tx,
    mock.question_ref(),
    mock.proposal_policy,
  )
  asked && answered_ok && name() != other_name && event_time > 0
}

fn types_name(r: transaction.OutputReference) -> ByteArray {
  utils.token_name_from_ref(r)
}
