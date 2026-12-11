use aiken/interval
use cardano/address.{Address, Inline, Pointer, Script}
use cardano/assets.{add, from_lovelace}
use cardano/transaction.{InlineDatum, Input, Output, Transaction}
use standing_answer/bet_mock.{
  bet_address, bet_hash, bet_input, bet_output, bet_ref, extra_token, fee_bps,
  maker, matched, offer, paid, question_final, question_in, question_ref,
  settle_by, settle_tx, setup, stake, tagged, take_action, take_tx, taker,
  taker_by, timeout_tx,
}
use standing_answer/bet_rules.{Setup, validate_spend}
use standing_answer/bet_types.{
  BetAction, BetDatum, Cancel, Matched, Offer, Settle, Take, Timeout,
}
use standing_answer/mock
use standing_answer/types.{No, Verdict, Void, Yes}

fn run(datum: BetDatum, action: BetAction, tx: Transaction) -> Bool {
  validate_spend(setup(), datum, action, bet_ref(), tx)
}

fn run_with(
  s: Setup,
  datum: BetDatum,
  action: BetAction,
  tx: Transaction,
) -> Bool {
  validate_spend(s, datum, action, bet_ref(), tx)
}

fn taking(datum: BetDatum, tx: Transaction) -> Bool {
  run(datum, take_action(), tx)
}

fn pointer_address() -> Address {
  Address {
    payment_credential: address.VerificationKey(
      #"01010101010101010101010101010101010101010101010101010101",
    ),
    stake_credential: Some(
      Pointer { slot_number: 1, transaction_index: 1, certificate_index: 1 },
    ),
  }
}

fn other_stake_address() -> Address {
  Address {
    payment_credential: Script(bet_hash),
    stake_credential: Some(
      Inline(
        address.VerificationKey(
          #"01010101010101010101010101010101010101010101010101010101",
        ),
      ),
    ),
  }
}

fn matched_with_stake(s: Int) -> BetDatum {
  expect Matched { question_nft, maker_side, maker, taker, settle_by, .. } = matched()
  Matched { question_nft, maker_side, maker, taker, stake: s, settle_by }
}

fn other_ref() -> Data {
  let r: Data = mock.ref(12)
  r
}

// ------------------------------------------------------------------- take

test take_ok() {
  taking(offer(), take_tx())
}

test take_on_an_open_question_ok() {
  let tx = Transaction {
    ..take_tx(),
    reference_inputs: [question_ref(question_in(mock.open_datum().state))],
  }
  taking(offer(), tx)
}

test take_final_question_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    reference_inputs: [question_ref(question_final(Yes))],
  }
  taking(offer(), tx)
}

test take_without_the_question_fails() fail {
  taking(offer(), Transaction { ..take_tx(), reference_inputs: [] })
}

test take_question_with_wrong_token_fails() fail {
  let datum = offer()
  expect Offer { side, maker, stake, taker_by, .. } = datum
  let other = Offer { question_nft: "other", side, maker, stake, taker_by }
  taking(other, take_tx())
}

test take_fake_question_at_another_address_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    reference_inputs: [
      bet_mock.fake_question(question_in(mock.open_datum().state)),
    ],
  }
  taking(offer(), tx)
}

test take_question_under_another_policy_fails() fail {
  let s = Setup {
    ..setup(),
    answer_policy: #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
  }
  run_with(s, offer(), take_action(), take_tx())
}

test take_two_questions_fails() fail {
  let second = Input {
    ..question_ref(question_in(mock.open_datum().state)),
    output_reference: mock.ref(6),
  }
  let tx = Transaction {
    ..take_tx(),
    reference_inputs: [
      question_ref(question_in(mock.open_datum().state)),
      second,
    ],
  }
  taking(offer(), tx)
}

test take_void_side_fails() fail {
  expect Offer { question_nft, maker, stake, taker_by, .. } = offer()
  let bad = Offer { question_nft, side: Void, maker, stake, taker_by }
  let out = Matched {
    question_nft,
    maker_side: Void,
    maker,
    taker: taker(),
    stake,
    settle_by: settle_by(),
  }
  let tx = Transaction {
    ..take_tx(),
    inputs: [bet_input(bad, stake), mock.plain_input(mock.ref(20))],
    outputs: [bet_output(out, 2 * stake)],
  }
  taking(bad, tx)
}

fn offer_of(s: Int) -> BetDatum {
  expect Offer { question_nft, side, maker, taker_by, .. } = offer()
  Offer { question_nft, side, maker, stake: s, taker_by }
}

fn take_for(s: Int) -> Bool {
  let tx = Transaction {
    ..take_tx(),
    inputs: [bet_input(offer_of(s), s), mock.plain_input(mock.ref(20))],
    outputs: [bet_output(matched_with_stake(s), 2 * s)],
  }
  taking(offer_of(s), tx)
}

test take_at_the_cap_ok() {
  // bond 100 ada, cap 50 percent
  take_for(50_000_000)
}

test take_over_the_cap_fails() fail {
  take_for(50_000_001)
}

test take_tiny_stake_fails() fail {
  take_for(1_999_999)
}

test take_at_the_minimum_stake_ok() {
  take_for(2_000_000)
}

test take_after_the_offer_expired_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    validity_range: interval.between(mock.cancel_by, taker_by + 1),
  }
  taking(offer(), tx)
}

test take_after_the_event_time_fails() fail {
  // The offer itself allows a later take, the question's event time does not.
  expect Offer { question_nft, side, maker, stake, .. } = offer()
  let late = Offer {
    question_nft,
    side,
    maker,
    stake,
    taker_by: taker_by + 100_000,
  }
  let tx = Transaction {
    ..take_tx(),
    validity_range: interval.between(mock.cancel_by, mock.event_time + 1),
  }
  taking(late, tx)
}

test take_once_an_answer_is_posted_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    reference_inputs: [
      question_ref(question_in(mock.answered_datum(mock.event_time).state)),
    ],
  }
  taking(offer(), tx)
}

test take_a_disputed_question_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    reference_inputs: [question_ref(question_in(mock.disputed_datum().state))],
  }
  taking(offer(), tx)
}

test take_exactly_at_the_cancel_time_ok() {
  let tx = Transaction {
    ..take_tx(),
    validity_range: interval.between(mock.cancel_by, taker_by - 1000),
  }
  taking(offer(), tx)
}

test take_before_the_cancel_time_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    validity_range: interval.between(mock.cancel_by - 1, taker_by - 1000),
  }
  taking(offer(), tx)
}

test take_with_no_lower_bound_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    validity_range: interval.before(taker_by - 1000),
  }
  taking(offer(), tx)
}

test take_with_no_upper_bound_fails() fail {
  let tx = Transaction { ..take_tx(), validity_range: interval.after(0) }
  taking(offer(), tx)
}

test take_court_longer_than_the_margin_fails() fail {
  let long = types.Terms { ..bet_mock.terms(), max_court: 604_800_001 }
  let q = types.AnswerDatum {
    ..question_in(mock.open_datum().state),
    terms: long,
  }
  expect Matched { question_nft, maker_side, maker, taker, stake, .. } = matched()
  let out = Matched {
    question_nft,
    maker_side,
    maker,
    taker,
    stake,
    settle_by: mock.answer_by + mock.window + 604_800_001 + bet_rules.margin,
  }
  let tx = Transaction {
    ..take_tx(),
    reference_inputs: [question_ref(q)],
    outputs: [bet_output(out, 2 * stake)],
  }
  taking(offer(), tx)
}

test take_offer_with_extra_lovelace_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    inputs: [bet_input(offer(), stake + 1), mock.plain_input(mock.ref(20))],
  }
  taking(offer(), tx)
}

test take_offer_short_of_its_stake_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    inputs: [bet_input(offer(), stake - 1), mock.plain_input(mock.ref(20))],
  }
  taking(offer(), tx)
}

test take_offer_with_a_junk_token_fails() fail {
  let junk = Input {
    output_reference: bet_ref(),
    output: extra_token(bet_output(offer(), stake)),
  }
  let tx = Transaction {
    ..take_tx(),
    inputs: [junk, mock.plain_input(mock.ref(20))],
  }
  taking(offer(), tx)
}

test take_fee_above_the_maximum_fails() fail {
  run_with(
    Setup { ..setup(), fee_bps: 1001 },
    offer(),
    take_action(),
    take_tx(),
  )
}

test take_negative_fee_fails() fail {
  run_with(Setup { ..setup(), fee_bps: -1 }, offer(), take_action(), take_tx())
}

test take_at_the_maximum_fee_ok() {
  run_with(
    Setup { ..setup(), fee_bps: 1000 },
    offer(),
    take_action(),
    take_tx(),
  )
}

test take_fee_address_with_pointer_fails() fail {
  run_with(
    Setup { ..setup(), fee_address: pointer_address() },
    offer(),
    take_action(),
    take_tx(),
  )
}

test take_maker_with_pointer_fails() fail {
  expect Offer { question_nft, side, stake, taker_by, .. } = offer()
  let bad = Offer {
    question_nft,
    side,
    maker: pointer_address(),
    stake,
    taker_by,
  }
  let out = Matched {
    question_nft,
    maker_side: side,
    maker: pointer_address(),
    taker: taker(),
    stake,
    settle_by: settle_by(),
  }
  let tx = Transaction {
    ..take_tx(),
    inputs: [bet_input(bad, stake), mock.plain_input(mock.ref(20))],
    outputs: [bet_output(out, 2 * stake)],
  }
  taking(bad, tx)
}

test take_taker_with_pointer_fails() fail {
  expect Matched { question_nft, maker_side, maker, stake, .. } = matched()
  let out = Matched {
    question_nft,
    maker_side,
    maker,
    taker: pointer_address(),
    stake,
    settle_by: settle_by(),
  }
  let tx = Transaction { ..take_tx(), outputs: [bet_output(out, 2 * stake)] }
  run(offer(), Take { taker: pointer_address() }, tx)
}

test take_taker_not_matching_the_output_fails() fail {
  run(offer(), Take { taker: mock.requester() }, take_tx())
}

test take_output_at_another_stake_address_fails() fail {
  let out = Output {
    ..bet_output(matched(), 2 * stake),
    address: other_stake_address(),
  }
  taking(offer(), Transaction { ..take_tx(), outputs: [out] })
}

test take_output_at_another_script_fails() fail {
  let out = Output {
    ..bet_output(matched(), 2 * stake),
    address: address.from_script(
      #"09090909090909090909090909090909090909090909090909090909",
    ),
  }
  taking(offer(), Transaction { ..take_tx(), outputs: [out] })
}

test take_output_with_a_reference_script_fails() fail {
  let out = Output {
    ..bet_output(matched(), 2 * stake),
    reference_script: Some(#"aa"),
  }
  taking(offer(), Transaction { ..take_tx(), outputs: [out] })
}

test take_matched_value_short_fails() fail {
  taking(
    offer(),
    Transaction { ..take_tx(), outputs: [bet_output(matched(), 2 * stake - 1)] },
  )
}

test take_matched_value_with_a_junk_token_fails() fail {
  let out = extra_token(bet_output(matched(), 2 * stake))
  taking(offer(), Transaction { ..take_tx(), outputs: [out] })
}

test take_matched_value_over_fails() fail {
  taking(
    offer(),
    Transaction { ..take_tx(), outputs: [bet_output(matched(), 2 * stake + 1)] },
  )
}

test take_matched_without_datum_fails() fail {
  let out = Output {
    ..bet_output(matched(), 2 * stake),
    datum: transaction.NoDatum,
  }
  taking(offer(), Transaction { ..take_tx(), outputs: [out] })
}

test take_matched_changes_the_maker_fails() fail {
  expect Matched { question_nft, maker_side, taker, stake, settle_by, .. } = matched()
  let bad = Matched {
    question_nft,
    maker_side,
    maker: mock.requester(),
    taker,
    stake,
    settle_by,
  }
  taking(
    offer(),
    Transaction { ..take_tx(), outputs: [bet_output(bad, 2 * stake)] },
  )
}

test take_matched_changes_the_taker_fails() fail {
  expect Matched { question_nft, maker_side, maker, stake, settle_by, .. } = matched()
  let bad = Matched {
    question_nft,
    maker_side,
    maker,
    taker: mock.requester(),
    stake,
    settle_by,
  }
  taking(
    offer(),
    Transaction { ..take_tx(), outputs: [bet_output(bad, 2 * stake)] },
  )
}

test take_matched_changes_the_side_fails() fail {
  expect Matched { question_nft, maker, taker, stake, settle_by, .. } = matched()
  let bad = Matched {
    question_nft,
    maker_side: No,
    maker,
    taker,
    stake,
    settle_by,
  }
  taking(
    offer(),
    Transaction { ..take_tx(), outputs: [bet_output(bad, 2 * stake)] },
  )
}

test take_matched_changes_the_question_fails() fail {
  expect Matched { maker_side, maker, taker, stake, settle_by, .. } = matched()
  let bad = Matched {
    question_nft: "other",
    maker_side,
    maker,
    taker,
    stake,
    settle_by,
  }
  taking(
    offer(),
    Transaction { ..take_tx(), outputs: [bet_output(bad, 2 * stake)] },
  )
}

test take_matched_halves_the_stake_fails() fail {
  taking(
    offer(),
    Transaction {
      ..take_tx(),
      outputs: [bet_output(matched_with_stake(stake / 2), 2 * stake)],
    },
  )
}

test take_matched_with_an_early_settle_by_fails() fail {
  expect Matched { question_nft, maker_side, maker, taker, stake, .. } = matched()
  let bad = Matched {
    question_nft,
    maker_side,
    maker,
    taker,
    stake,
    settle_by: settle_by() - 1,
  }
  taking(
    offer(),
    Transaction { ..take_tx(), outputs: [bet_output(bad, 2 * stake)] },
  )
}

test take_matched_with_a_late_settle_by_fails() fail {
  expect Matched { question_nft, maker_side, maker, taker, stake, .. } = matched()
  let bad = Matched {
    question_nft,
    maker_side,
    maker,
    taker,
    stake,
    settle_by: settle_by() + 1,
  }
  taking(
    offer(),
    Transaction { ..take_tx(), outputs: [bet_output(bad, 2 * stake)] },
  )
}

test take_with_a_second_script_output_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    outputs: [
      bet_output(matched(), 2 * stake),
      bet_output(matched(), 2_000_000),
    ],
  }
  taking(offer(), tx)
}

test take_with_two_offers_fails() fail {
  let second = Input {
    output_reference: mock.ref(13),
    output: bet_output(offer(), stake),
  }
  let tx = Transaction {
    ..take_tx(),
    inputs: [bet_input(offer(), stake), second],
    outputs: [
      bet_output(matched(), 2 * stake),
      bet_output(matched(), 2 * stake),
    ],
  }
  taking(offer(), tx)
}

test take_a_matched_bet_fails() fail {
  let tx = Transaction {
    ..take_tx(),
    inputs: [bet_input(matched(), 2 * stake)],
  }
  taking(matched(), tx)
}

// ----------------------------------------------------------------- settle

fn settling(datum: BetDatum, tx: Transaction) -> Bool {
  run(datum, Settle, tx)
}

test settle_yes_pays_the_maker_ok() {
  settling(matched(), settle_tx(Yes))
}

test settle_no_pays_the_taker_ok() {
  settling(matched(), settle_tx(No))
}

test settle_void_refunds_both_ok() {
  settling(matched(), settle_tx(Void))
}

test settle_pays_the_loser_fails() fail {
  // the answer is no, but the maker is paid
  let tx = Transaction { ..settle_tx(No), outputs: settle_tx(Yes).outputs }
  settling(matched(), tx)
}

test settle_open_question_fails() fail {
  let tx = Transaction {
    ..settle_tx(Yes),
    reference_inputs: [question_ref(question_in(mock.open_datum().state))],
  }
  settling(matched(), tx)
}

test settle_without_the_question_fails() fail {
  settling(matched(), Transaction { ..settle_tx(Yes), reference_inputs: [] })
}

test settle_fake_question_fails() fail {
  let tx = Transaction {
    ..settle_tx(Yes),
    reference_inputs: [bet_mock.fake_question(question_final(Yes))],
  }
  settling(matched(), tx)
}

test settle_question_as_a_normal_input_fails() fail {
  let tx = Transaction {
    ..settle_tx(Yes),
    inputs: [bet_input(matched(), 2 * stake), question_ref(question_final(Yes))],
    reference_inputs: [],
  }
  settling(matched(), tx)
}

test settle_another_question_fails() fail {
  let tx = Transaction {
    ..settle_tx(Yes),
    reference_inputs: [
      Input {
        output_reference: mock.question_ref(),
        output: Output {
          ..mock.question_output(question_final(Yes), 106_000_000),
          value: from_lovelace(106_000_000) |> add(mock.policy, "other", 1),
        },
      },
    ],
  }
  settling(matched(), tx)
}

test settle_underpaying_the_winner_fails() fail {
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let tx = Transaction {
    ..settle_tx(Yes),
    outputs: [paid(maker(), pot - fee - 1), paid(mock.fee_address(), fee)],
  }
  settling(matched(), tx)
}

test settle_without_the_fee_fails() fail {
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let tx = Transaction { ..settle_tx(Yes), outputs: [paid(maker(), pot - fee)] }
  settling(matched(), tx)
}

test settle_fee_to_another_address_fails() fail {
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let tx = Transaction {
    ..settle_tx(Yes),
    outputs: [paid(maker(), pot - fee), paid(mock.requester(), fee)],
  }
  settling(matched(), tx)
}

test settle_untagged_payout_fails() fail {
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let tx = Transaction {
    ..settle_tx(Yes),
    outputs: [
      Output { ..paid(maker(), pot - fee), datum: transaction.NoDatum },
      paid(mock.fee_address(), fee),
    ],
  }
  settling(matched(), tx)
}

test settle_payout_tagged_for_another_bet_fails() fail {
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let tx = Transaction {
    ..settle_tx(Yes),
    outputs: [
      tagged(paid(maker(), pot - fee), other_ref()),
      paid(mock.fee_address(), fee),
    ],
  }
  settling(matched(), tx)
}

test settle_payout_tagged_with_the_question_name_fails() fail {
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let tx = Transaction {
    ..settle_tx(Yes),
    outputs: [
      Output { ..paid(maker(), pot - fee), datum: InlineDatum(mock.name()) },
      paid(mock.fee_address(), fee),
    ],
  }
  settling(matched(), tx)
}

test settle_split_payout_does_not_count_twice_fails() fail {
  // two half outputs are fine, but not when one is tagged for another bet
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let tx = Transaction {
    ..settle_tx(Yes),
    outputs: [
      paid(maker(), pot - fee - 5_000_000),
      tagged(paid(maker(), 5_000_000), other_ref()),
      paid(mock.fee_address(), fee),
    ],
  }
  settling(matched(), tx)
}

test settle_void_pays_one_side_only_fails() fail {
  let tx = Transaction { ..settle_tx(Void), outputs: [paid(maker(), stake)] }
  settling(matched(), tx)
}

test settle_void_takes_a_fee_fails() fail {
  let tx = Transaction {
    ..settle_tx(Void),
    outputs: [paid(maker(), stake - 1_000_000), paid(taker(), stake)],
  }
  settling(matched(), tx)
}

test settle_void_pays_the_maker_twice_fails() fail {
  let tx = Transaction {
    ..settle_tx(Void),
    outputs: [paid(maker(), stake), paid(maker(), stake)],
  }
  settling(matched(), tx)
}

test settle_two_bets_in_one_transaction_fails() fail {
  // a second bet on the same question: one payout cannot serve both
  let second = Input {
    output_reference: mock.ref(13),
    output: bet_output(matched(), 2 * stake),
  }
  let tx = Transaction {
    ..settle_tx(Yes),
    inputs: [bet_input(matched(), 2 * stake), second],
  }
  settling(matched(), tx)
}

test settle_an_offer_fails() fail {
  let tx = Transaction { ..settle_tx(Yes), inputs: [bet_input(offer(), stake)] }
  settling(offer(), tx)
}

test settle_with_the_same_person_on_both_sides_ok() {
  let same = Matched {
    question_nft: mock.name(),
    maker_side: Yes,
    maker: maker(),
    taker: maker(),
    stake,
    settle_by: settle_by(),
  }
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let tx = Transaction {
    ..settle_tx(Yes),
    inputs: [bet_input(same, 2 * stake)],
    outputs: [paid(maker(), pot - fee), paid(mock.fee_address(), fee)],
  }
  settling(same, tx)
}

test settle_with_the_same_person_on_both_sides_void_needs_both_refunds() fail {
  let same = Matched {
    question_nft: mock.name(),
    maker_side: Yes,
    maker: maker(),
    taker: maker(),
    stake,
    settle_by: settle_by(),
  }
  let tx = Transaction {
    ..settle_tx(Void),
    inputs: [bet_input(same, 2 * stake)],
    outputs: [paid(maker(), stake)],
  }
  settling(same, tx)
}

test small_pot_waives_the_fee() {
  // 2 ada each, 5 percent of 4 ada is below the smallest fee output
  let small = matched_with_stake(2_000_000)
  let tx = Transaction {
    ..settle_tx(Yes),
    inputs: [bet_input(small, 4_000_000)],
    outputs: [paid(maker(), 4_000_000)],
  }
  settling(small, tx)
}

test small_pot_taking_the_waived_fee_is_not_required() fail {
  let small = matched_with_stake(2_000_000)
  let tx = Transaction {
    ..settle_tx(Yes),
    inputs: [bet_input(small, 4_000_000)],
    outputs: [paid(maker(), 3_999_999)],
  }
  settling(small, tx)
}

test settle_fee_exactly_at_the_minimum_is_charged() {
  // 12 ada each at 5 percent: the fee is exactly the smallest fee output
  let edge = matched_with_stake(12_000_000)
  let tx = Transaction {
    ..settle_tx(Yes),
    inputs: [bet_input(edge, 24_000_000)],
    outputs: [
      paid(maker(), 24_000_000 - 1_200_000),
      paid(mock.fee_address(), 1_200_000),
    ],
  }
  settling(edge, tx)
}

test settle_fee_exactly_at_the_minimum_without_the_fee_output_fails() fail {
  let edge = matched_with_stake(12_000_000)
  let tx = Transaction {
    ..settle_tx(Yes),
    inputs: [bet_input(edge, 24_000_000)],
    outputs: [paid(maker(), 24_000_000)],
  }
  settling(edge, tx)
}

// ----------------------------------------------------------------- cancel

fn signed_by_maker(tx: Transaction) -> Transaction {
  Transaction {
    ..tx,
    extra_signatories: [
      #"02020202020202020202020202020202020202020202020202020202",
    ],
  }
}

fn cancel_tx() -> Transaction {
  Transaction { ..transaction.placeholder, inputs: [bet_input(offer(), stake)] }
}

test cancel_by_the_maker_ok() {
  run(offer(), Cancel, signed_by_maker(cancel_tx()))
}

test cancel_without_the_makers_signature_fails() fail {
  run(offer(), Cancel, cancel_tx())
}

test cancel_by_someone_else_fails() fail {
  let tx = Transaction {
    ..cancel_tx(),
    extra_signatories: [
      #"03030303030303030303030303030303030303030303030303030303",
    ],
  }
  run(offer(), Cancel, tx)
}

test cancel_a_matched_bet_fails() fail {
  let tx = signed_by_maker(
    Transaction { ..cancel_tx(), inputs: [bet_input(matched(), 2 * stake)] },
  )
  run(matched(), Cancel, tx)
}

test cancel_after_the_offer_expired_ok() {
  let tx = Transaction {
    ..signed_by_maker(cancel_tx()),
    validity_range: interval.after(taker_by + 1),
  }
  run(offer(), Cancel, tx)
}

test cancel_with_two_bet_inputs_fails() fail {
  let second = Input {
    output_reference: mock.ref(13),
    output: bet_output(offer(), stake),
  }
  let tx = Transaction {
    ..signed_by_maker(cancel_tx()),
    inputs: [bet_input(offer(), stake), second],
  }
  run(offer(), Cancel, tx)
}

// ---------------------------------------------------------------- timeout

fn timing_out(datum: BetDatum, tx: Transaction) -> Bool {
  run(datum, Timeout, tx)
}

test timeout_after_settle_by_ok() {
  timing_out(matched(), timeout_tx())
}

test timeout_with_an_unsettled_question_ok() {
  timing_out(matched(), timeout_tx())
}

test timeout_with_a_disputed_question_ok() {
  let tx = Transaction {
    ..timeout_tx(),
    reference_inputs: [question_ref(question_in(mock.disputed_datum().state))],
  }
  timing_out(matched(), tx)
}

test timeout_without_showing_the_question_fails() fail {
  let tx = Transaction { ..timeout_tx(), reference_inputs: [] }
  timing_out(matched(), tx)
}

test timeout_with_an_answered_question_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    reference_inputs: [
      question_ref(question_in(mock.answered_datum(mock.answered_at()).state)),
    ],
  }
  timing_out(matched(), tx)
}

test timeout_with_a_cancelled_question_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    reference_inputs: [question_ref(question_final(Void))],
  }
  timing_out(matched(), tx)
}

test timeout_exactly_at_settle_by_ok() {
  let tx = Transaction {
    ..timeout_tx(),
    validity_range: interval.after(settle_by()),
  }
  timing_out(matched(), tx)
}

test timeout_one_millisecond_early_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    validity_range: interval.after(settle_by() - 1),
  }
  timing_out(matched(), tx)
}

test timeout_without_a_lower_bound_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    validity_range: interval.before(settle_by() + 5),
  }
  timing_out(matched(), tx)
}

test timeout_with_a_settled_question_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    reference_inputs: [question_ref(question_final(Yes))],
  }
  timing_out(matched(), tx)
}

test timeout_with_a_void_record_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    reference_inputs: [question_ref(question_final(Void))],
  }
  timing_out(matched(), tx)
}

test timeout_with_a_settled_record_among_others_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    reference_inputs: [
      question_ref(question_in(mock.open_datum().state)),
      Input {
        ..question_ref(question_final(Yes)),
        output_reference: mock.ref(6),
      },
    ],
  }
  timing_out(matched(), tx)
}

test timeout_ignores_a_settled_record_of_another_question_ok() {
  let other = Input {
    output_reference: mock.ref(6),
    output: Output {
      ..mock.question_output(question_final(Yes), 106_000_000),
      value: from_lovelace(106_000_000) |> add(mock.policy, "other", 1),
    },
  }
  let tx = Transaction {
    ..timeout_tx(),
    reference_inputs: [
      question_ref(question_in(mock.open_datum().state)),
      other,
    ],
  }
  timing_out(matched(), tx)
}

test timeout_refunding_the_maker_short_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    outputs: [paid(maker(), stake - 1), paid(taker(), stake)],
  }
  timing_out(matched(), tx)
}

test timeout_refunding_only_one_side_fails() fail {
  let tx = Transaction { ..timeout_tx(), outputs: [paid(maker(), stake)] }
  timing_out(matched(), tx)
}

test timeout_untagged_refund_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    outputs: [
      Output { ..paid(maker(), stake), datum: transaction.NoDatum },
      paid(taker(), stake),
    ],
  }
  timing_out(matched(), tx)
}

test timeout_refund_tagged_for_another_bet_fails() fail {
  let tx = Transaction {
    ..timeout_tx(),
    outputs: [tagged(paid(maker(), stake), other_ref()), paid(taker(), stake)],
  }
  timing_out(matched(), tx)
}

test timeout_an_offer_fails() fail {
  let tx = Transaction { ..timeout_tx(), inputs: [bet_input(offer(), stake)] }
  timing_out(offer(), tx)
}

test timeout_with_two_bets_fails() fail {
  let second = Input {
    output_reference: mock.ref(13),
    output: bet_output(matched(), 2 * stake),
  }
  let tx = Transaction {
    ..timeout_tx(),
    inputs: [bet_input(matched(), 2 * stake), second],
  }
  timing_out(matched(), tx)
}

// ------------------------------------------------------------- generic

test the_spent_input_must_exist() fail {
  validate_spend(setup(), matched(), Settle, mock.ref(99), settle_tx(Yes))
}

fn verdict_name(v: Verdict) -> ByteArray {
  when v is {
    Yes -> "yes"
    No -> "no"
    Void -> "void"
  }
}

test verdict_names_are_distinct() {
  verdict_name(Yes) != verdict_name(No) && verdict_name(No) != verdict_name(
    Void,
  )
}

test a_bet_at_a_key_address_cannot_be_spent_by_the_script() fail {
  // the input being spent must itself be at a script
  let tx = Transaction {
    ..settle_tx(Yes),
    inputs: [
      Input {
        output_reference: bet_ref(),
        output: Output {
          ..bet_output(matched(), 2 * stake),
          address: bet_mock.maker(),
        },
      },
    ],
  }
  settling(matched(), tx)
}

test bet_address_is_a_script_address() {
  bet_address().payment_credential == Script(bet_hash)
}
