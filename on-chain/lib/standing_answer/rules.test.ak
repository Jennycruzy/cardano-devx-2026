use aiken/collection/list
use aiken/fuzz
use aiken/interval
use aiken/primitive/bytearray
use cardano/address
use cardano/assets.{add, from_asset, from_lovelace, lovelace_of}
use cardano/transaction.{InlineDatum, Output, Transaction}
use standing_answer/mock.{
  answer_by, answer_tx, answered_at, answered_datum, answerer, ask_tx, bond,
  cancel_by, event_time, fee, fee_address, final_datum, finalise_tx, name, open_datum,
  other_person, plain_input, policy, question, question_input, question_output,
  question_ref, record_ada, ref, requester, reward, seed_ref, settings_policy,
  settings_token, spending, terms, window, with_tag,
}
use standing_answer/rules.{fee_of, validate_ask, validate_burn}
use standing_answer/types.{
  Answer, AnswerDatum, Answered, Cancelled, CancelAsk, Final, FinaliseUnchallenged,
  Question, Terms, Unchallenged, Void, Yes,
}

// ----------------------------------------------------------------- helpers

fn validate_spend(
  action: types.Action,
  tx: Transaction,
  own_ref: transaction.OutputReference,
) -> Bool {
  rules.validate_spend(action, tx, own_ref, mock.proposal_policy)
}

fn ask(tx: Transaction) -> Bool {
  validate_ask(tx, policy, seed_ref(), settings_policy, settings_token)
}

fn do_answer(tx: Transaction) -> Bool {
  validate_spend(
    Answer {
      answer: Yes,
      answerer: answerer(),
      evidence_url: "https://example.org/evidence/1",
    },
    tx,
    question_ref(),
  )
}

fn do_finalise(tx: Transaction) -> Bool {
  validate_spend(FinaliseUnchallenged, tx, question_ref())
}

fn do_cancel(tx: Transaction) -> Bool {
  validate_spend(CancelAsk, tx, question_ref())
}

fn requester_key() -> ByteArray {
  expect address.VerificationKey(key) = requester().payment_credential
  key
}

fn cancelled_datum(datum: AnswerDatum) -> AnswerDatum {
  AnswerDatum {
    ..datum,
    state: Final { answer: Void, evidence_url: "", how: Cancelled },
  }
}

/// A valid cancellation of an unanswered question before its event: the
/// question is kept as a void record and the reward goes back.
fn cancel_tx() -> Transaction {
  Transaction {
    ..spending(open_datum(), reward + record_ada, 1000, cancel_by - 1000),
    outputs: [
      mock.question_output(cancelled_datum(open_datum()), record_ada),
      mock.payout(requester(), reward),
    ],
    extra_signatories: [requester_key()],
  }
}

fn with_datum(output: Output, datum: AnswerDatum) -> Output {
  Output { ..output, datum: InlineDatum(datum) }
}

fn with_question(question: Question) -> AnswerDatum {
  AnswerDatum { ..open_datum(), question }
}

fn bytes_of_length(size: Int) -> ByteArray {
  if size <= 0 {
    ""
  } else {
    bytearray.push(bytes_of_length(size - 1), 120)
  }
}

fn only_output(tx: Transaction) -> Output {
  expect [out, ..] = tx.outputs
  out
}

// --------------------------------------------------------------------- ask

test ask_works() {
  ask(ask_tx())
}

test ask_with_zero_fee_works() {
  let free = Terms { ..terms(), fee_bps: 0 }
  let settings_with_zero_fee = mock.settings_input_with(free)
  let out = only_output(ask_tx())
    |> with_datum(AnswerDatum { ..open_datum(), terms: free })
  ask(
    Transaction {
      ..ask_tx(),
      reference_inputs: [settings_with_zero_fee],
      outputs: [out],
    },
  )
}

test mint_non_open_fails() fail {
  let tx = ask_tx()
  let out = only_output(tx) |> with_datum(answered_datum(0))
  ask(Transaction { ..tx, outputs: [out] })
}

test mint_straight_into_final_fails() fail {
  let tx = ask_tx()
  let out = only_output(tx) |> with_datum(final_datum())
  ask(Transaction { ..tx, outputs: [out] })
}

test ask_terms_differing_from_settings_fails() fail {
  let tx = ask_tx()
  let cheaper = AnswerDatum {
    ..open_datum(),
    terms: Terms { ..terms(), bond: 1 },
  }
  ask(Transaction { ..tx, outputs: [only_output(tx) |> with_datum(cheaper)] })
}

test ask_without_settings_fails() fail {
  ask(Transaction { ..ask_tx(), reference_inputs: [] })
}

test ask_with_settings_under_another_policy_fails() fail {
  // A settings-shaped UTxO whose token sits under a different policy.
  let genuine = mock.settings_input()
  let forged = transaction.Input {
    ..genuine,
    output: Output {
      ..genuine.output,
      value: from_lovelace(2_000_000) |> add(policy, settings_token, 1),
    },
  }
  ask(Transaction { ..ask_tx(), reference_inputs: [forged] })
}

test ask_when_seed_is_not_spent_fails() fail {
  ask(Transaction { ..ask_tx(), inputs: [plain_input(ref(5))] })
}

test ask_with_token_not_named_from_seed_fails() fail {
  let tx = ask_tx()
  let wrong = bytearray.push(name(), 1)
  let out = Output {
    ..only_output(tx),
    value: from_lovelace(reward + record_ada) |> add(policy, wrong, 1),
  }
  ask(Transaction { ..tx, outputs: [out], mint: from_asset(policy, wrong, 1) })
}

test ask_minting_two_tokens_fails() fail {
  ask(Transaction { ..ask_tx(), mint: from_asset(policy, name(), 2) })
}

test ask_minting_a_second_token_fails() fail {
  let extra = from_asset(policy, "another", 1)
  ask(
    Transaction {
      ..ask_tx(),
      mint: assets.merge(from_asset(policy, name(), 1), extra),
    },
  )
}

test ask_with_output_at_another_address_fails() fail {
  let tx = ask_tx()
  ask(
    Transaction {
      ..tx,
      outputs: [Output { ..only_output(tx), address: other_person() }],
    },
  )
}

test ask_with_output_at_other_stake_credential_fails() fail {
  let tx = ask_tx()
  let staked = address.Address {
    payment_credential: address.Script(policy),
    stake_credential: Some(
      address.Inline(address.VerificationKey(requester_key())),
    ),
  }
  ask(
    Transaction {
      ..tx,
      outputs: [Output { ..only_output(tx), address: staked }],
    },
  )
}

test ask_with_reference_script_fails() fail {
  let tx = ask_tx()
  ask(
    Transaction {
      ..tx,
      outputs: [Output { ..only_output(tx), reference_script: Some(policy) }],
    },
  )
}

test dust_token_fails() fail {
  let tx = ask_tx()
  let out = Output {
    ..only_output(tx),
    value: only_output(tx).value |> add(#"dd", "dust", 1),
  }
  ask(Transaction { ..tx, outputs: [out] })
}

test ask_with_wrong_lovelace_fails() fail {
  let tx = ask_tx()
  let out = Output {
    ..only_output(tx),
    value: from_lovelace(reward + record_ada + 1) |> add(policy, name(), 1),
  }
  ask(Transaction { ..tx, outputs: [out] })
}

test ask_with_event_after_deadline_fails() fail {
  let q = Question { ..question(), event_time: answer_by + 1 }
  let tx = ask_tx()
  ask(
    Transaction {
      ..tx,
      outputs: [only_output(tx) |> with_datum(with_question(q))],
    },
  )
}

test ask_with_fee_below_one_ada_fails() fail {
  // 2% of 10 ADA is 0.2 ADA: too small to be an output of its own.
  let q = Question { ..question(), reward: 10_000_000 }
  let tx = ask_tx()
  let out = Output {
    ..only_output(tx),
    value: from_lovelace(10_000_000 + record_ada) |> add(policy, name(), 1),
  }
  ask(Transaction { ..tx, outputs: [out |> with_datum(with_question(q))] })
}

test oversized_question_fails() fail {
  let q = Question { ..question(), text: bytes_of_length(257) }
  let tx = ask_tx()
  ask(
    Transaction {
      ..tx,
      outputs: [only_output(tx) |> with_datum(with_question(q))],
    },
  )
}

test question_text_at_the_limit_works() {
  let q = Question { ..question(), text: bytes_of_length(256) }
  let tx = ask_tx()
  ask(
    Transaction {
      ..tx,
      outputs: [only_output(tx) |> with_datum(with_question(q))],
    },
  )
}

test oversized_source_fails() fail {
  let q = Question { ..question(), source: bytes_of_length(129) }
  let tx = ask_tx()
  ask(
    Transaction {
      ..tx,
      outputs: [only_output(tx) |> with_datum(with_question(q))],
    },
  )
}

test oversized_void_rule_fails() fail {
  let q = Question { ..question(), void_rule: bytes_of_length(129) }
  let tx = ask_tx()
  ask(
    Transaction {
      ..tx,
      outputs: [only_output(tx) |> with_datum(with_question(q))],
    },
  )
}

test burning_a_question_token_fails() fail {
  validate_burn(
    Transaction { ..ask_tx(), mint: from_asset(policy, name(), -1) },
    policy,
  )
}

test minting_more_under_the_burn_redeemer_fails() fail {
  validate_burn(ask_tx(), policy)
}

// ------------------------------------------------------------- cancel ask

test cancel_before_event_works() {
  do_cancel(cancel_tx())
}

test cancel_after_deadline_without_answer_works() {
  let tx = cancel_tx()
  do_cancel(Transaction { ..tx, validity_range: interval.after(answer_by + 1) })
}

test cancel_while_answers_can_still_come_fails() fail {
  let tx = cancel_tx()
  do_cancel(
    Transaction {
      ..tx,
      validity_range: interval.between(event_time + 10, event_time + 20),
    },
  )
}

test cancel_at_the_cancel_time_fails() fail {
  let tx = cancel_tx()
  do_cancel(Transaction { ..tx, validity_range: interval.before(cancel_by) })
}

test cancel_after_the_cancel_time_but_before_the_event_fails() fail {
  let tx = cancel_tx()
  do_cancel(
    Transaction {
      ..tx,
      validity_range: interval.between(cancel_by - 10, event_time - 10),
    },
  )
}

test cancel_one_millisecond_before_the_cancel_time_works() {
  let tx = cancel_tx()
  do_cancel(
    Transaction { ..tx, validity_range: interval.before(cancel_by - 1) },
  )
}

test cancel_by_someone_else_fails() fail {
  do_cancel(Transaction { ..cancel_tx(), extra_signatories: [#"99"] })
}

test cancel_keeps_the_question_as_a_void_record() {
  expect [record, ..] = cancel_tx().outputs
  expect InlineDatum(raw) = record.datum
  expect datum: AnswerDatum = raw
  datum.state == Final { answer: Void, evidence_url: "", how: Cancelled }
}

test cancel_recording_another_verdict_fails() fail {
  let datum =
    AnswerDatum {
      ..open_datum(),
      state: Final { answer: Yes, evidence_url: "", how: Cancelled },
    }
  do_cancel(
    Transaction {
      ..cancel_tx(),
      outputs: [
        mock.question_output(datum, record_ada),
        mock.payout(requester(), reward),
      ],
    },
  )
}

test cancel_recorded_as_unchallenged_fails() fail {
  let datum =
    AnswerDatum {
      ..open_datum(),
      state: Final { answer: Void, evidence_url: "", how: Unchallenged },
    }
  do_cancel(
    Transaction {
      ..cancel_tx(),
      outputs: [
        mock.question_output(datum, record_ada),
        mock.payout(requester(), reward),
      ],
    },
  )
}

test cancel_with_the_record_below_record_ada_fails() fail {
  do_cancel(
    Transaction {
      ..cancel_tx(),
      outputs: [
        mock.question_output(cancelled_datum(open_datum()), record_ada - 1),
        mock.payout(requester(), reward),
      ],
    },
  )
}

test cancel_without_a_continuation_fails() fail {
  do_cancel(
    Transaction {
      ..cancel_tx(),
      outputs: [mock.payout(requester(), reward + record_ada)],
    },
  )
}

test cancel_paying_the_requester_less_fails() fail {
  do_cancel(
    Transaction {
      ..cancel_tx(),
      outputs: [
        mock.question_output(cancelled_datum(open_datum()), record_ada),
        mock.payout(requester(), reward - 1),
      ],
    },
  )
}

test cancel_paying_someone_else_fails() fail {
  do_cancel(
    Transaction {
      ..cancel_tx(),
      outputs: [
        mock.question_output(cancelled_datum(open_datum()), record_ada),
        mock.payout(other_person(), reward),
      ],
    },
  )
}

test cancel_with_payout_for_another_question_fails() fail {
  do_cancel(
    Transaction {
      ..cancel_tx(),
      outputs: [
        mock.question_output(cancelled_datum(open_datum()), record_ada),
        with_tag(mock.payout(requester(), reward), "other question"),
      ],
    },
  )
}

test a_cancelled_question_can_not_be_spent_again() fail {
  let datum = cancelled_datum(open_datum())
  do_cancel(
    Transaction {
      ..cancel_tx(),
      inputs: [question_input(question_ref(), datum, record_ada)],
    },
  )
}

/// A cancellation after the deadline that pays the requester everything the
/// question UTxO holds.
fn late_cancel_tx(datum: AnswerDatum, lovelace: Int) -> Transaction {
  Transaction {
    ..cancel_tx(),
    inputs: [question_input(question_ref(), datum, lovelace)],
    validity_range: interval.after(answer_by + 1),
    outputs: [
      mock.question_output(cancelled_datum(datum), record_ada),
      mock.payout(requester(), lovelace - record_ada),
    ],
  }
}

test late_cancel_of_an_open_question_works() {
  do_cancel(late_cancel_tx(open_datum(), reward + record_ada))
}

test cancel_after_an_answer_fails() fail {
  do_cancel(
    late_cancel_tx(answered_datum(answered_at()), reward + record_ada + bond),
  )
}

test cancel_at_the_deadline_fails() fail {
  do_cancel(
    Transaction {
      ..late_cancel_tx(open_datum(), reward + record_ada),
      validity_range: interval.after(answer_by),
    },
  )
}

fn script_requester() -> address.Address {
  address.from_script(
    #"09090909090909090909090909090909090909090909090909090909",
  )
}

fn script_cancel_tx() -> Transaction {
  let datum = AnswerDatum {
    ..open_datum(),
    question: Question { ..question(), requester: script_requester() },
  }
  Transaction {
    ..cancel_tx(),
    inputs: [question_input(question_ref(), datum, reward + record_ada)],
    outputs: [
      mock.question_output(cancelled_datum(datum), record_ada),
      mock.payout(script_requester(), reward),
    ],
    extra_signatories: [],
    withdrawals: [Pair(script_requester().payment_credential, 0)],
  }
}

test cancel_by_a_script_requester_works() {
  do_cancel(script_cancel_tx())
}

test cancel_by_a_script_requester_without_its_withdrawal_fails() fail {
  do_cancel(Transaction { ..script_cancel_tx(), withdrawals: [] })
}

// ------------------------------------------------------------------ answer

test answer_works() {
  do_answer(answer_tx())
}

test answer_before_event_fails() fail {
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      validity_range: interval.between(event_time - 1, event_time + 600_000),
    },
  )
}

test answer_after_deadline_fails() fail {
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      validity_range: interval.between(event_time + 1000, answer_by + 1),
      outputs: [only_output(tx) |> with_datum(answered_datum(answer_by + 1))],
    },
  )
}

test answer_without_time_bounds_fails() fail {
  do_answer(
    Transaction { ..answer_tx(), validity_range: interval.after(event_time) },
  )
}

test answer_at_is_upper_bound() {
  // Recording the upper bound of the validity range is accepted.
  do_answer(answer_tx())
}

test answer_backdated_to_the_lower_bound_fails() fail {
  let tx = answer_tx()
  let backdated = only_output(tx)
    |> with_datum(answered_datum(event_time + 1000))
  do_answer(Transaction { ..tx, outputs: [backdated] })
}

test answer_stamped_in_the_future_fails() fail {
  let tx = answer_tx()
  let later = only_output(tx)
    |> with_datum(answered_datum(event_time + 700_000))
  do_answer(Transaction { ..tx, outputs: [later] })
}

test oversized_bond_fails() fail {
  let tx = answer_tx()
  let out = Output {
    ..only_output(tx),
    value: from_lovelace(reward + record_ada + bond + 1)
      |> add(policy, name(), 1),
  }
  do_answer(Transaction { ..tx, outputs: [out] })
}

test undersized_bond_fails() fail {
  let tx = answer_tx()
  let out = Output {
    ..only_output(tx),
    value: from_lovelace(reward + record_ada + bond - 1)
      |> add(policy, name(), 1),
  }
  do_answer(Transaction { ..tx, outputs: [out] })
}

fn answer_with_evidence(evidence: ByteArray) -> Bool {
  let upper = event_time + 600_000
  let tx = answer_tx()
  let datum = AnswerDatum {
    ..open_datum(),
    state: Answered {
      answer: Yes,
      answerer: answerer(),
      at: upper,
      evidence_url: evidence,
    },
  }
  validate_spend(
    Answer { answer: Yes, answerer: answerer(), evidence_url: evidence },
    Transaction { ..tx, outputs: [only_output(tx) |> with_datum(datum)] },
    question_ref(),
  )
}

test oversized_evidence_fails() fail {
  answer_with_evidence(bytes_of_length(129))
}

test evidence_at_the_limit_works() {
  answer_with_evidence(bytes_of_length(128))
}

test answer_recorded_differently_from_the_redeemer_fails() fail {
  let tx = answer_tx()
  let datum = AnswerDatum {
    ..open_datum(),
    state: Answered {
      answer: Void,
      answerer: answerer(),
      at: event_time + 600_000,
      evidence_url: "https://example.org/evidence/1",
    },
  }
  do_answer(
    Transaction { ..tx, outputs: [only_output(tx) |> with_datum(datum)] },
  )
}

test answer_changing_the_question_fails() fail {
  let tx = answer_tx()
  let changed = AnswerDatum {
    ..answered_datum(event_time + 600_000),
    question: Question { ..question(), reward: 1 },
  }
  do_answer(
    Transaction { ..tx, outputs: [only_output(tx) |> with_datum(changed)] },
  )
}

test answer_changing_the_terms_fails() fail {
  let tx = answer_tx()
  let changed = AnswerDatum {
    ..answered_datum(event_time + 600_000),
    terms: Terms { ..terms(), bond: 1 },
  }
  do_answer(
    Transaction { ..tx, outputs: [only_output(tx) |> with_datum(changed)] },
  )
}

test answering_twice_fails() fail {
  // The input is already answered; the output is what a second answer with a
  // second bond would look like.
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      inputs: [
        question_input(
          question_ref(),
          answered_datum(answered_at()),
          reward + record_ada + bond,
        ),
      ],
      outputs: [
        question_output(
          answered_datum(answered_at()),
          reward + record_ada + 2 * bond,
        ),
      ],
    },
  )
}

test continuation_address_pinned_to_another_address() fail {
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      outputs: [Output { ..only_output(tx), address: other_person() }],
    },
  )
}

test continuation_address_pinned_to_another_stake_credential() fail {
  let tx = answer_tx()
  let staked = address.Address {
    payment_credential: address.Script(policy),
    stake_credential: Some(
      address.Inline(address.VerificationKey(requester_key())),
    ),
  }
  do_answer(
    Transaction {
      ..tx,
      outputs: [Output { ..only_output(tx), address: staked }],
    },
  )
}

test continuation_with_reference_script_fails() fail {
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      outputs: [Output { ..only_output(tx), reference_script: Some(policy) }],
    },
  )
}

test continuation_with_dust_token_fails() fail {
  let tx = answer_tx()
  let out = Output {
    ..only_output(tx),
    value: only_output(tx).value |> add(#"dd", "dust", 1),
  }
  do_answer(Transaction { ..tx, outputs: [out] })
}

test answer_without_continuation_fails() fail {
  do_answer(Transaction { ..answer_tx(), outputs: [] })
}

test fake_question_utxo_fails() fail {
  // Same address and datum as a real question, but no question token.
  let tx = answer_tx()
  let fake = Output {
    ..question_output(open_datum(), reward + record_ada),
    value: from_lovelace(reward + record_ada),
  }
  do_answer(
    Transaction {
      ..tx,
      inputs: [
        transaction.Input { output_reference: question_ref(), output: fake },
      ],
    },
  )
}

test two_questions_one_proposal_fails() fail {
  // Two questions at the script in one transaction.
  let tx = answer_tx()
  expect [first] = tx.inputs
  do_answer(
    Transaction {
      ..tx,
      inputs: [first, question_input(ref(2), open_datum(), reward + record_ada)],
    },
  )
}

test two_questions_settled_together_fail() fail {
  let tx = finalise_tx()
  expect [first] = tx.inputs
  do_finalise(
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

// -------------------------------------------------- finalise unchallenged

test finalise_unchallenged_works() {
  do_finalise(finalise_tx())
}

test early_finalise_fails() fail {
  let tx = finalise_tx()
  do_finalise(
    Transaction {
      ..tx,
      validity_range: interval.between(
        answered_at() + window - 1,
        answered_at() + window + 600_000,
      ),
    },
  )
}

test finalise_without_lower_bound_fails() fail {
  do_finalise(
    Transaction {
      ..finalise_tx(),
      validity_range: interval.before(answered_at() + window + 1),
    },
  )
}

test finalise_with_wrong_final_state_fails() fail {
  let tx = finalise_tx()
  expect [cont, ..rest] = tx.outputs
  let flipped = AnswerDatum {
    ..final_datum(),
    state: Final {
      answer: Void,
      evidence_url: "https://example.org/evidence/1",
      how: Unchallenged,
    },
  }
  do_finalise(
    Transaction { ..tx, outputs: [cont |> with_datum(flipped), ..rest] },
  )
}

test finalise_paying_the_answerer_less_fails() fail {
  let tx = finalise_tx()
  expect [cont, _, fee_out] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      outputs: [cont, mock.payout(answerer(), bond + reward - fee - 1), fee_out],
    },
  )
}

test finalise_without_fee_payout_fails() fail {
  let tx = finalise_tx()
  expect [cont, to_answerer, _] = tx.outputs
  do_finalise(Transaction { ..tx, outputs: [cont, to_answerer] })
}

test finalise_paying_the_answerer_in_place_of_the_fee_address_fails() fail {
  let tx = finalise_tx()
  expect [cont, to_answerer, _] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      outputs: [cont, to_answerer, mock.payout(answerer(), fee)],
    },
  )
}

test two_questions_one_payout_fails() fail {
  // The only payouts are tagged for a different question.
  let tx = finalise_tx()
  expect [cont, _, _] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      outputs: [
        cont,
        with_tag(mock.payout(answerer(), bond + reward - fee), "other question"),
        with_tag(mock.payout(fee_address(), fee), "other question"),
      ],
    },
  )
}

test untagged_payout_fails() fail {
  let tx = finalise_tx()
  expect [cont, _, fee_out] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      outputs: [
        cont,
        Output {
          address: answerer(),
          value: from_lovelace(bond + reward - fee),
          datum: transaction.NoDatum,
          reference_script: None,
        },
        fee_out,
      ],
    },
  )
}

test finalise_with_answerer_as_fee_address_works() {
  let same = Terms { ..terms(), fee_address: answerer() }
  let datum = AnswerDatum { ..answered_datum(answered_at()), terms: same }
  let final = AnswerDatum { ..final_datum(), terms: same }
  let tx = finalise_tx()
  expect [cont, ..] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      inputs: [
        question_input(question_ref(), datum, reward + record_ada + bond),
      ],
      outputs: [
        cont |> with_datum(final),
        mock.payout(answerer(), bond + reward),
      ],
    },
  )
}

test one_payout_cannot_cover_the_answerer_and_the_fee_address_fails() fail {
  let same = Terms { ..terms(), fee_address: answerer() }
  let datum = AnswerDatum { ..answered_datum(answered_at()), terms: same }
  let final = AnswerDatum { ..final_datum(), terms: same }
  let tx = finalise_tx()
  expect [cont, ..] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      inputs: [
        question_input(question_ref(), datum, reward + record_ada + bond),
      ],
      outputs: [
        cont |> with_datum(final),
        mock.payout(answerer(), bond + reward - fee),
      ],
    },
  )
}

test finalise_with_a_topped_up_record_works() {
  let tx = finalise_tx()
  expect [_, rest_a, rest_b] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      outputs: [
        question_output(final_datum(), record_ada + 1_000_000),
        rest_a,
        rest_b,
      ],
    },
  )
}

test finalise_with_the_record_below_record_ada_fails() fail {
  let tx = finalise_tx()
  expect [_, rest_a, rest_b] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      outputs: [question_output(final_datum(), record_ada - 1), rest_a, rest_b],
    },
  )
}

test finalise_changing_the_record_address_fails() fail {
  let tx = finalise_tx()
  expect [cont, rest_a, rest_b] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      outputs: [Output { ..cont, address: other_person() }, rest_a, rest_b],
    },
  )
}

test finalise_with_dust_token_in_the_record_fails() fail {
  let tx = finalise_tx()
  expect [cont, rest_a, rest_b] = tx.outputs
  do_finalise(
    Transaction {
      ..tx,
      outputs: [
        Output { ..cont, value: cont.value |> add(#"dd", "dust", 1) },
        rest_a,
        rest_b,
      ],
    },
  )
}

test finalising_an_open_question_fails() fail {
  let tx = finalise_tx()
  do_finalise(
    Transaction {
      ..tx,
      inputs: [
        question_input(question_ref(), open_datum(), reward + record_ada),
      ],
    },
  )
}

// ------------------------------------------------- final is terminal, etc.

fn settled_tx() -> Transaction {
  Transaction {
    ..finalise_tx(),
    inputs: [question_input(question_ref(), final_datum(), record_ada)],
  }
}

test spending_a_settled_question_fails() fail {
  do_finalise(settled_tx())
}

test answering_a_settled_question_fails() fail {
  do_answer(settled_tx())
}

test cancelling_a_settled_question_fails() fail {
  do_cancel(settled_tx())
}

// -------------------------------------------------------------- properties

/// Answer time bounds: an answer is accepted exactly when the whole validity
/// range lies between the event time and the answer deadline.
test prop_answer_accepted_only_inside_the_time_bounds(
  (offset, span) via fuzz.tuple(
    fuzz.int_between(-5_000_000, 100_000_000),
    fuzz.int_between(0, 100_000_000),
  ),
) {
  let lower = event_time + offset
  let upper = lower + span
  let tx = Transaction {
    ..spending(open_datum(), reward + record_ada, lower, upper),
    outputs: [
      question_output(answered_datum(upper), reward + record_ada + bond),
    ],
  }
  let expected = lower >= event_time && upper <= answer_by
  fuzz.label_if(@"accepted", expected)
  do_answer(tx) == expected
}

/// Finalising only opens once the challenge window has fully passed.
test prop_finalise_accepted_only_after_the_window(
  (offset, span) via fuzz.tuple(
    fuzz.int_between(-10_000_000, 10_000_000),
    fuzz.int_between(0, 10_000_000),
  ),
) {
  let lower = answered_at() + window + offset
  let tx = Transaction {
    ..spending(
      answered_datum(answered_at()),
      reward + record_ada + bond,
      lower,
      lower + span,
    ),
    outputs: finalise_tx().outputs,
  }
  let expected = offset >= 0
  fuzz.label_if(@"accepted", expected)
  do_finalise(tx) == expected
}

fn money() -> Fuzzer<(Int, Int, Int, Int)> {
  fuzz.tuple4(
    fuzz.int_between(0, 1_000_000_000_000),
    fuzz.int_between(1_000_000, 10_000_000_000),
    fuzz.int_between(0, 10_000),
    fuzz.int_between(1_000_000, 10_000_000),
  )
}

fn settlement(
  reward_amount: Int,
  bond_amount: Int,
  bps: Int,
  record: Int,
  answerer_pay: Int,
  record_lovelace: Int,
) -> Transaction {
  let custom_terms = Terms {
    ..terms(),
    bond: bond_amount,
    fee_bps: bps,
    record_ada: record,
  }
  let custom_question = Question { ..question(), reward: reward_amount }
  let input_datum = AnswerDatum {
    question: custom_question,
    terms: custom_terms,
    state: Answered {
      answer: Yes,
      answerer: answerer(),
      at: answered_at(),
      evidence_url: "https://example.org/evidence/1",
    },
  }
  let output_datum = AnswerDatum {
    question: custom_question,
    terms: custom_terms,
    state: Final {
      answer: Yes,
      evidence_url: "https://example.org/evidence/1",
      how: Unchallenged,
    },
  }
  let fee_amount = fee_of(reward_amount, bps)
  Transaction {
    ..spending(
      input_datum,
      reward_amount + record + bond_amount,
      answered_at() + window,
      answered_at() + window + 1000,
    ),
    outputs: [
      question_output(output_datum, record_lovelace),
      mock.payout(answerer(), answerer_pay),
      mock.payout(fee_address(), fee_amount),
    ],
  }
}

fn lovelace_out(tx: Transaction) -> Int {
  list_sum(tx.outputs)
}

fn list_sum(outputs: List<Output>) -> Int {
  when outputs is {
    [] -> 0
    [o, ..rest] -> lovelace_of(o.value) + list_sum(rest)
  }
}

/// Value conservation: with exact payouts the transition is accepted and every
/// lovelace of the input is accounted for in the outputs.
test prop_finalise_unchallenged_conserves_value(
  (reward_amount, bond_amount, bps, record) via money(),
) {
  let fee_amount = fee_of(reward_amount, bps)
  let owed = bond_amount + reward_amount - fee_amount
  let tx = settlement(reward_amount, bond_amount, bps, record, owed, record)
  expect [input] = tx.inputs
  do_finalise(tx) && lovelace_out(tx) == lovelace_of(input.output.value)
}

/// Paying the answerer even one lovelace less than owed is rejected.
test prop_finalise_underpaying_the_answerer_fails(
  ((reward_amount, bond_amount, bps, record), short) via fuzz.tuple(
    money(),
    fuzz.int_between(1, 1_000_000),
  ),
) {
  let fee_amount = fee_of(reward_amount, bps)
  let owed = bond_amount + reward_amount - fee_amount
  let tx = settlement(
    reward_amount,
    bond_amount,
    bps,
    record,
    owed - short,
    record,
  )
  !do_finalise(tx)
}

/// The record keeps at least its own lovelace; a smaller amount is rejected.
test prop_finalise_with_a_smaller_record_fails(
  ((reward_amount, bond_amount, bps, record), delta) via fuzz.tuple(
    money(),
    fuzz.int_between(-999_999, -1),
  ),
) {
  let fee_amount = fee_of(reward_amount, bps)
  let owed = bond_amount + reward_amount - fee_amount
  let tx = settlement(
    reward_amount,
    bond_amount,
    bps,
    record,
    owed,
    record + delta,
  )
  !do_finalise(tx)
}

/// A bigger record (a top-up from the submitter) is accepted.
test prop_finalise_with_a_topped_up_record_works(
  ((reward_amount, bond_amount, bps, record), extra) via fuzz.tuple(
    money(),
    fuzz.int_between(0, 1_000_000_000),
  ),
) {
  let fee_amount = fee_of(reward_amount, bps)
  let owed = bond_amount + reward_amount - fee_amount
  let tx = settlement(
    reward_amount,
    bond_amount,
    bps,
    record,
    owed,
    record + extra,
  )
  do_finalise(tx)
}

/// An answer's continuation must hold exactly the input plus one bond.
test prop_answer_continuation_value_is_exact(
  delta via fuzz.int_between(-9_999_999, 1_000_000_000),
) {
  let upper = event_time + 600_000
  let lovelace = reward + record_ada + bond + delta
  let tx = Transaction {
    ..spending(open_datum(), reward + record_ada, event_time + 1000, upper),
    outputs: [question_output(answered_datum(upper), lovelace)],
  }
  do_answer(tx) == ( delta == 0 )
}

// ------------------------------------------------- more spend-side checks

test answer_at_the_event_time_works() {
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      validity_range: interval.between(event_time, event_time + 600_000),
    },
  )
}

test answer_at_the_deadline_works() {
  let tx = answer_tx()
  let datum = answered_datum(answer_by)
  do_answer(
    Transaction {
      ..tx,
      validity_range: interval.between(event_time + 1000, answer_by),
      outputs: [only_output(tx) |> with_datum(datum)],
    },
  )
}

test answer_by_an_unpayable_address_fails() fail {
  let who = address.Address {
    payment_credential: address.VerificationKey(#"01"),
    stake_credential: None,
  }
  let upper = event_time + 600_000
  let datum = AnswerDatum {
    ..open_datum(),
    state: Answered { answer: Yes, answerer: who, at: upper, evidence_url: "e" },
  }
  let tx = answer_tx()
  validate_spend(
    Answer { answer: Yes, answerer: who, evidence_url: "e" },
    Transaction { ..tx, outputs: [only_output(tx) |> with_datum(datum)] },
    question_ref(),
  )
}

test answer_continuation_without_a_datum_fails() fail {
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      outputs: [Output { ..only_output(tx), datum: transaction.NoDatum }],
    },
  )
}

test answer_continuation_with_a_datum_hash_fails() fail {
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      outputs: [
        Output { ..only_output(tx), datum: transaction.DatumHash(#"aa") },
      ],
    },
  )
}

test question_input_with_a_datum_hash_fails() fail {
  let tx = answer_tx()
  expect [input] = tx.inputs
  do_answer(
    Transaction {
      ..tx,
      inputs: [
        transaction.Input {
          ..input,
          output: Output { ..input.output, datum: transaction.DatumHash(#"aa") },
        },
      ],
    },
  )
}

test question_input_holding_two_question_tokens_fails() fail {
  let tx = answer_tx()
  expect [input] = tx.inputs
  do_answer(
    Transaction {
      ..tx,
      inputs: [
        transaction.Input {
          ..input,
          output: Output {
            ..input.output,
            value: input.output.value |> add(policy, "second", 1),
          },
        },
      ],
    },
  )
}

test answer_found_by_token_not_by_position() {
  let tx = answer_tx()
  do_answer(
    Transaction {
      ..tx,
      outputs: [mock.payout(other_person(), 5_000_000), only_output(tx)],
    },
  )
}

test fee_just_below_the_minimum_fails() fail {
  // 1.1 ADA fee is below the smallest tagged output.
  let t = Terms { ..terms(), fee_bps: 110 }
  let q = Question { ..question(), reward: 100_000_000 }
  let d = AnswerDatum { question: q, terms: t, state: types.Open }
  ask(
    Transaction {
      ..ask_tx(),
      reference_inputs: [mock.settings_input_with(t)],
      outputs: [question_output(d, 100_000_000 + record_ada)],
    },
  )
}

test fee_at_the_minimum_works() {
  // 1.2 ADA fee on a 100 ADA reward.
  let t = Terms { ..terms(), fee_bps: 120 }
  let q = Question { ..question(), reward: 100_000_000 }
  let d = AnswerDatum { question: q, terms: t, state: types.Open }
  ask(
    Transaction {
      ..ask_tx(),
      reference_inputs: [mock.settings_input_with(t)],
      outputs: [question_output(d, 100_000_000 + record_ada)],
    },
  )
}

fn other_question_output(
  lovelace: Int,
  datum: AnswerDatum,
  token: ByteArray,
) -> Output {
  Output {
    ..question_output(datum, lovelace),
    value: from_lovelace(lovelace) |> add(policy, token, 1),
  }
}

test two_real_questions_sharing_one_payout_fail() fail {
  // Two questions settle in one transaction and the only payouts are those of
  // the first. The second question's validator must refuse; both run.
  let second_name = "second question"
  let second_ref = ref(2)
  let tx = finalise_tx()
  expect [first_input] = tx.inputs
  let second_input = transaction.Input {
    output_reference: second_ref,
    output: other_question_output(
      reward + record_ada + bond,
      answered_datum(answered_at()),
      second_name,
    ),
  }
  let both = Transaction {
    ..tx,
    inputs: [first_input, second_input],
    outputs: [
      question_output(final_datum(), record_ada),
      other_question_output(record_ada, final_datum(), second_name),
      ..list.drop(tx.outputs, 1)
    ],
  }
  validate_spend(FinaliseUnchallenged, both, question_ref()) && validate_spend(
    FinaliseUnchallenged,
    both,
    second_ref,
  )
}
