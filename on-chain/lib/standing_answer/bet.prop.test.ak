//// Property tests for the bet script: money in equals money out.

use aiken/collection/list
use aiken/fuzz
use aiken/interval
use cardano/address.{Address}
use cardano/transaction.{Transaction, placeholder}
use standing_answer/bet_mock.{
  bet_input, bet_output, bet_ref, maker, paid, question_final, question_ref,
  settle_by, setup, take_tx, taker, taker_by,
}
use standing_answer/bet_rules.{
  dues, fee_of, max_fee_bps, min_stake, validate_spend,
}
use standing_answer/bet_types.{BetDatum, Matched, Offer, Settle, Take}
use standing_answer/mock
use standing_answer/types.{No, Verdict, Void, Yes}

fn verdict_from(n: Int) -> Verdict {
  if n == 0 {
    Yes
  } else if n == 1 {
    No
  } else {
    Void
  }
}

fn total(owed: List<(Address, Int)>) -> Int {
  list.foldl(owed, 0, fn(due, sum) { sum + due.2nd })
}

fn bet_money() -> Fuzzer<(Int, Int, Int)> {
  fuzz.tuple3(
    fuzz.int_between(min_stake, 1_000_000_000_000),
    fuzz.int_between(0, max_fee_bps),
    fuzz.int_between(0, 2),
  )
}

fn owed_for(stake: Int, bps: Int, n: Int) -> List<(Address, Int)> {
  dues(verdict_from(n), Yes, maker(), taker(), stake, bps, mock.fee_address())
}

/// Whatever the verdict, the payouts add up to exactly the two stakes.
test prop_payouts_add_up_to_the_pot(s via bet_money()) {
  let (stake, bps, n) = s
  total(owed_for(stake, bps, n)) == 2 * stake
}

/// Nothing is owed a negative amount.
test prop_no_negative_payout(s via bet_money()) {
  let (stake, bps, n) = s
  list.all(owed_for(stake, bps, n), fn(due) { due.2nd >= 0 })
}

/// A void question refunds each side its own stake, with no fee.
test prop_void_refunds_in_full(s via bet_money()) {
  let (stake, bps, _) = s
  owed_for(stake, bps, 2) == [(maker(), stake), (taker(), stake)]
}

/// The fee is never above the maximum share of the pot.
test prop_fee_is_capped(s via bet_money()) {
  let (stake, bps, _) = s
  fee_of(2 * stake, bps) <= 2 * stake * max_fee_bps / 10_000
}

/// The winner always gets at least the pot minus the maximum fee share.
test prop_winner_keeps_the_pot_minus_fee(s via bet_money()) {
  let (stake, bps, _) = s
  expect [(winner, amount), ..] = owed_for(stake, bps, 0)
  winner == maker() && amount >= 2 * stake - 2 * stake * max_fee_bps / 10_000
}

fn matched_for(stake: Int) -> BetDatum {
  Matched {
    question_nft: mock.name(),
    maker_side: Yes,
    maker: maker(),
    taker: taker(),
    stake,
    settle_by: settle_by(),
  }
}

fn settle_with(stake: Int, bps: Int, n: Int, cut: Int) -> Bool {
  let verdict = verdict_from(n)
  let owed = dues(
    verdict,
    Yes,
    maker(),
    taker(),
    stake,
    bps,
    mock.fee_address(),
  )
  // one payout, the first positive one, is reduced by `cut`
  let outputs = list.indexed_map(
    owed,
    fn(i, due) {
      paid(
        due.1st,
        due.2nd - if i == 0 {
          cut
        } else {
          0
        },
      )
    },
  )
  let tx = Transaction {
    ..placeholder,
    inputs: [bet_input(matched_for(stake), 2 * stake)],
    reference_inputs: [question_ref(question_final(verdict))],
    outputs,
  }
  validate_spend(
    bet_rules.Setup { ..setup(), fee_bps: bps },
    matched_for(stake),
    Settle,
    bet_ref(),
    tx,
  )
}

/// Exactly the owed payouts settle the bet, whoever wins.
test prop_exact_payouts_settle(s via bet_money()) {
  let (stake, bps, n) = s
  settle_with(stake, bps, n, 0)
}

/// One lovelace less to the first recipient and the bet does not settle.
test prop_a_short_payout_does_not_settle(s via bet_money()) {
  let (stake, bps, n) = s
  !settle_with(stake, bps, n, 1)
}

fn take_for(stake: Int) -> Bool {
  let o = Offer {
    question_nft: mock.name(),
    side: Yes,
    maker: maker(),
    stake,
    taker_by,
  }
  let tx = Transaction {
    ..take_tx(),
    inputs: [bet_input(o, stake), mock.plain_input(mock.ref(20))],
    outputs: [bet_output(matched_for(stake), 2 * stake)],
    validity_range: interval.between(mock.cancel_by, taker_by),
  }
  validate_spend(setup(), o, Take { taker: taker() }, bet_ref(), tx)
}

/// A bet can be taken exactly when the stake is within the cap (half the
/// bond in the fixtures) and at least the minimum.
test prop_take_respects_the_cap(stake via fuzz.int_between(1, 120_000_000)) {
  take_for(stake) == ( stake >= min_stake && stake <= 50_000_000 )
}
