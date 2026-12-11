//// Fixtures for the bet tests.

use aiken/interval
use cardano/address.{Address}
use cardano/assets.{add, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use standing_answer/bet_rules.{Setup, margin}
use standing_answer/bet_types.{BetAction, BetDatum, Matched, Offer, Take}
use standing_answer/mock
use standing_answer/types.{
  AnswerDatum, Final, No, State, Terms, Unchallenged, Verdict, Void, Yes,
}

pub const bet_hash = #"bebebebebebebebebebebebebebebebebebebebebebebebebebebebe"

pub const fee_bps = 500

pub const stake = 20_000_000

pub const taker_by = 1_050_000_000

pub fn bet_address() -> Address {
  address.from_script(bet_hash)
}

pub fn setup() -> Setup {
  Setup { answer_policy: mock.policy, fee_bps, fee_address: mock.fee_address() }
}

pub fn maker() -> Address {
  mock.answerer()
}

pub fn taker() -> Address {
  mock.other_person()
}

/// The reference of the bet UTxO that is spent.
pub fn bet_ref() -> OutputReference {
  mock.ref(11)
}

/// Terms with a bond big enough that a fee can be charged on a bet.
pub fn terms() -> Terms {
  Terms { ..mock.terms(), bond: 100_000_000, max_bet_per_bond_bps: 5000 }
}

pub fn question_in(state: State) -> AnswerDatum {
  AnswerDatum { ..mock.datum_in(state), terms: terms() }
}

pub fn question_final(verdict: Verdict) -> AnswerDatum {
  question_in(Final { answer: verdict, evidence_url: "", how: Unchallenged })
}

pub fn question_ref(datum: AnswerDatum) -> Input {
  mock.question_input(mock.question_ref(), datum, 106_000_000)
}

pub fn settle_by() -> Int {
  mock.answer_by + mock.window + terms().max_court + margin
}

pub fn offer() -> BetDatum {
  Offer {
    question_nft: mock.name(),
    side: Yes,
    maker: maker(),
    stake,
    taker_by,
  }
}

pub fn matched() -> BetDatum {
  Matched {
    question_nft: mock.name(),
    maker_side: Yes,
    maker: maker(),
    taker: taker(),
    stake,
    settle_by: settle_by(),
  }
}

pub fn bet_output(datum: BetDatum, lovelace: Int) -> Output {
  Output {
    address: bet_address(),
    value: from_lovelace(lovelace),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

pub fn bet_input(datum: BetDatum, lovelace: Int) -> Input {
  Input { output_reference: bet_ref(), output: bet_output(datum, lovelace) }
}

/// A payout to `to`, tagged with the bet's own reference.
pub fn paid(to: Address, lovelace: Int) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(bet_ref()),
    reference_script: None,
  }
}

pub fn tagged(output: Output, tag: Data) -> Output {
  Output { ..output, datum: InlineDatum(tag) }
}

/// A question reference that holds the token but belongs to nobody: same
/// datum, right token, wrong address.
pub fn fake_question(datum: AnswerDatum) -> Input {
  Input {
    output_reference: mock.question_ref(),
    output: Output {
      ..mock.question_output(datum, 106_000_000),
      address: address.from_script(
        #"09090909090909090909090909090909090909090909090909090909",
      ),
    },
  }
}

/// A valid transaction that takes the offer.
pub fn take_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [bet_input(offer(), stake), mock.plain_input(mock.ref(20))],
    reference_inputs: [
      question_ref(question_in(mock.answered_datum(mock.answered_at()).state)),
    ],
    outputs: [bet_output(matched(), 2 * stake)],
    validity_range: interval.between(mock.cancel_by, taker_by - 1000),
  }
}

pub fn take_action() -> BetAction {
  Take { taker: taker() }
}

/// A valid transaction that settles the matched bet for `verdict` with the
/// payouts that are owed.
pub fn settle_tx(verdict: Verdict) -> Transaction {
  let pot = 2 * stake
  let fee = bet_rules.fee_of(pot, fee_bps)
  let outputs = when verdict is {
    Void -> [paid(maker(), stake), paid(taker(), stake)]
    Yes -> [paid(maker(), pot - fee), paid(mock.fee_address(), fee)]
    No -> [paid(taker(), pot - fee), paid(mock.fee_address(), fee)]
  }
  Transaction {
    ..placeholder,
    inputs: [bet_input(matched(), 2 * stake)],
    reference_inputs: [question_ref(question_final(verdict))],
    outputs,
  }
}

/// A valid timeout transaction: the question is shown, still open.
pub fn timeout_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [bet_input(matched(), 2 * stake)],
    reference_inputs: [question_ref(question_in(mock.open_datum().state))],
    outputs: [paid(maker(), stake), paid(taker(), stake)],
    validity_range: interval.after(settle_by()),
  }
}

pub fn extra_token(output: Output) -> Output {
  Output { ..output, value: output.value |> add(mock.policy, "junk", 1) }
}
