//// Rules of the bet script. A bet is a standing offer that anyone can match;
//// the matched bet pays the winner from the settled question, refunds both
//// sides when the question is void, and refunds both sides after a long
//// timeout when the question never settles.
////
//// Rules that hold for every spend:
//// - exactly one input of the transaction sits at the bet script;
//// - every payout carries the bet's own output reference as inline datum, so
////   one output can never pay two bets;
//// - the question is only ever read from a reference input that holds its
////   token at the answer script's address.
////
//// Creating an offer runs no script. So every check happens when the offer
//// is taken, and an offer that could never be taken can only be cancelled.

use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{Address, Script}
use cardano/assets.{Lovelace, PolicyId, from_lovelace, lovelace_of, match}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
}
use contracts_library/authorization
use standing_answer/bet_types.{
  BetAction, BetDatum, Cancel, Matched, Offer, Settle, Take, Timeout,
}
use standing_answer/read
use standing_answer/rules.{address_ok, min_fee}
use standing_answer/types.{Final, Verdict, Void}

/// Smallest stake. Keeps every payout a valid output.
pub const min_stake = 2_000_000

/// The most the bet fee can be, in basis points of the pot.
pub const max_fee_bps = 1_000

/// Extra time after the question's latest possible court before a matched bet
/// can be refunded for lack of a settled record (7 days, in milliseconds).
pub const margin = 604_800_000

/// The fee on a pot. A fee too small to be an output of its own is waived.
pub fn fee_of(pot: Int, fee_bps: Int) -> Int {
  let fee = pot * fee_bps / 10_000
  if fee >= min_fee {
    fee
  } else {
    0
  }
}

/// The payouts of a settled bet: who is owed what.
pub fn dues(
  verdict: Verdict,
  maker_side: Verdict,
  maker: Address,
  taker: Address,
  stake: Lovelace,
  fee_bps: Int,
  fee_address: Address,
) -> List<(Address, Lovelace)> {
  if verdict == Void {
    [(maker, stake), (taker, stake)]
  } else {
    let pot = 2 * stake
    let fee = fee_of(pot, fee_bps)
    let winner = if verdict == maker_side {
      maker
    } else {
      taker
    }
    [(winner, pot - fee), (fee_address, fee)]
  }
}

/// Lovelace paid to `address` by outputs tagged with `tag`.
pub fn paid_to(outputs: List<Output>, address: Address, tag: Data) -> Int {
  list.foldl(
    outputs,
    0,
    fn(o, total) {
      if o.address == address && o.datum == InlineDatum(tag) {
        total + lovelace_of(o.value)
      } else {
        total
      }
    },
  )
}

/// Every recipient is paid at least the sum owed to its address, by outputs
/// tagged with `tag`.
pub fn pays(
  outputs: List<Output>,
  owed: List<(Address, Lovelace)>,
  tag: Data,
) -> Bool {
  list.all(
    owed,
    fn(due) {
      let (to, _) = due
      let total = list.foldl(
        owed,
        0,
        fn(other, sum) {
          let (address, amount) = other
          if address == to {
            sum + amount
          } else {
            sum
          }
        },
      )
      paid_to(outputs, to, tag) >= total
    },
  )
}

/// The checks that depend on the bet script's parameters.
pub type Setup {
  answer_policy: PolicyId,
  fee_bps: Int,
  fee_address: Address,
}

/// Entry point of the spending side.
pub fn validate_spend(
  setup: Setup,
  datum: BetDatum,
  action: BetAction,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(own) = find_input(tx.inputs, own_ref)
  expect Script(hash) = own.output.address.payment_credential
  let one_bet_input = 1 == list.count(
    tx.inputs,
    fn(i) { i.output.address.payment_credential == Script(hash) },
  )
  one_bet_input && when action is {
    Take { taker } -> take(setup, datum, taker, own, hash, tx)
    Settle -> settle(setup, datum, own_ref, tx)
    Cancel -> cancel(datum, tx)
    Timeout -> timeout(setup, datum, own_ref, tx)
  }
}

fn take(
  setup: Setup,
  datum: BetDatum,
  taker: Address,
  own: Input,
  hash: PolicyId,
  tx: Transaction,
) -> Bool {
  expect Offer { question_nft, side, maker, stake, taker_by } = datum
  expect Some(question) = read.read_question(
    setup.answer_policy,
    question_nft,
    tx.reference_inputs,
  )
  let terms = question.terms
  let still_open = when question.state is {
    Final { .. } -> False
    _ -> True
  }
  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  expect Finite(lower) = tx.validity_range.lower_bound.bound_type
  expect [out] = list.filter(
    tx.outputs,
    fn(o) { o.address.payment_credential == Script(hash) },
  )
  expect InlineDatum(raw) = out.datum
  expect next: BetDatum = raw
  and {
    still_open,
    lower >= question.question.cancel_by,
    side != Void,
    stake >= min_stake,
    stake * 10_000 <= terms.bond * terms.max_bet_per_bond_bps,
    upper <= taker_by,
    terms.max_court <= margin,
    match(own.output.value, from_lovelace(stake), ==),
    setup.fee_bps >= 0,
    setup.fee_bps <= max_fee_bps,
    address_ok(setup.fee_address),
    address_ok(maker),
    address_ok(taker),
    out.address == own.output.address,
    out.reference_script == None,
    match(out.value, from_lovelace(2 * stake), ==),
    next == Matched {
      question_nft,
      maker_side: side,
      maker,
      taker,
      stake,
      settle_by: question.question.answer_by + terms.answer_window + terms.max_court + margin,
    },
  }
}

fn settle(
  setup: Setup,
  datum: BetDatum,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Matched { question_nft, maker_side, maker, taker, stake, .. } = datum
  expect Some(verdict) = read.read_final(
    setup.answer_policy,
    question_nft,
    tx.reference_inputs,
  )
  let tag: Data = own_ref
  pays(
    tx.outputs,
    dues(
      verdict,
      maker_side,
      maker,
      taker,
      stake,
      setup.fee_bps,
      setup.fee_address,
    ),
    tag,
  )
}

fn cancel(datum: BetDatum, tx: Transaction) -> Bool {
  expect Offer { maker, .. } = datum
  authorization.is_authorized(
    maker.payment_credential,
    tx.extra_signatories,
    tx.withdrawals,
  )
}

fn timeout(
  setup: Setup,
  datum: BetDatum,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Matched { question_nft, maker, taker, stake, settle_by, .. } = datum
  expect Finite(lower) = tx.validity_range.lower_bound.bound_type
  let tag: Data = own_ref
  and {
    lower >= settle_by,
    read.is_open_or_disputed(
      setup.answer_policy,
      question_nft,
      tx.reference_inputs,
    ),
    pays(tx.outputs, [(maker, stake), (taker, stake)], tag),
  }
}
