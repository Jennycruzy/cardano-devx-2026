//// Fixtures for tests: a question, its terms, and transactions around it.

use aiken/interval
use cardano/address.{Address}
use cardano/assets.{add, from_asset, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}
use contracts_library/dao/utils.{token_name_from_ref}
use contracts_library/settings/types as settings_types
use standing_answer/types.{
  AnswerDatum, AnswerSettings, Answered, Final, Open, Question, State, Terms,
  Unchallenged, Yes,
}

pub const policy = #"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"

pub const settings_policy =
  #"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"

pub const settings_token = "answer settings"

pub const proposal_policy =
  #"cccccccccccccccccccccccccccccccccccccccccccccccccccccccc"

pub const event_time = 1_000_000_000

pub const answer_by = 1_086_400_000

pub const window = 3_600_000

pub const bond = 10_000_000

pub const reward = 100_000_000

pub const record_ada = 4_000_000

pub const fee = 2_000_000

pub fn key_address(byte: ByteArray) -> Address {
  address.from_verification_key(byte)
}

pub fn requester() -> Address {
  key_address(#"01010101010101010101010101010101010101010101010101010101")
}

pub fn answerer() -> Address {
  key_address(#"02020202020202020202020202020202020202020202020202020202")
}

pub fn other_person() -> Address {
  key_address(#"03030303030303030303030303030303030303030303030303030303")
}

pub fn fee_address() -> Address {
  key_address(#"04040404040404040404040404040404040404040404040404040404")
}

pub fn sink_address() -> Address {
  key_address(#"05050505050505050505050505050505050505050505050505050505")
}

pub fn script_address() -> Address {
  address.from_script(policy)
}

pub fn ref(index: Int) -> OutputReference {
  OutputReference {
    transaction_id: #"0000000000000000000000000000000000000000000000000000000000000000",
    output_index: index,
  }
}

/// The input a question is created from.
pub fn seed_ref() -> OutputReference {
  ref(0)
}

/// Where the question UTxO sits when it is spent.
pub fn question_ref() -> OutputReference {
  ref(1)
}

pub fn name() -> ByteArray {
  token_name_from_ref(seed_ref())
}

pub fn terms() -> Terms {
  Terms {
    answer_window: window,
    bond,
    fee_bps: 200,
    fee_address: fee_address(),
    effect_yes: #"e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1e1",
    effect_no: #"e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2e2",
    effect_void: #"e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3e3",
    max_court: 7_200_000,
    sink_address: sink_address(),
    max_bet_per_bond_bps: 5000,
    record_ada,
  }
}

pub fn question() -> Question {
  Question {
    text: "Will the ADA/USD price be above 0.50 at 12:00 UTC on 2026-12-20?",
    source: "https://example.org/prices/ada-usd",
    event_time,
    void_rule: "Void if the source shows no price for that minute",
    requester: requester(),
    reward,
    answer_by,
  }
}

pub fn datum_in(state: State) -> AnswerDatum {
  AnswerDatum { question: question(), terms: terms(), state }
}

pub fn open_datum() -> AnswerDatum {
  datum_in(Open)
}

/// An answer given at `at` (the upper bound of the answering transaction).
pub fn answered_datum(at: Int) -> AnswerDatum {
  datum_in(
    Answered {
      answer: Yes,
      answerer: answerer(),
      at,
      evidence_url: "https://example.org/evidence/1",
    },
  )
}

pub fn final_datum() -> AnswerDatum {
  datum_in(
    Final {
      answer: Yes,
      evidence_url: "https://example.org/evidence/1",
      how: Unchallenged,
    },
  )
}

/// A question UTxO output holding the question token and `lovelace`.
pub fn question_output(datum: AnswerDatum, lovelace: Int) -> Output {
  Output {
    address: script_address(),
    value: from_lovelace(lovelace) |> add(policy, name(), 1),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

pub fn question_input(
  output_ref: OutputReference,
  datum: AnswerDatum,
  lovelace: Int,
) -> Input {
  Input {
    output_reference: output_ref,
    output: question_output(datum, lovelace),
  }
}

pub fn plain_input(output_ref: OutputReference) -> Input {
  Input {
    output_reference: output_ref,
    output: Output {
      address: key_address(
        #"07070707070707070707070707070707070707070707070707070707",
      ),
      value: from_lovelace(50_000_000),
      datum: NoDatum,
      reference_script: None,
    },
  }
}

pub fn settings_input() -> Input {
  let current: Data = AnswerSettings { terms: terms() }
  Input {
    output_reference: ref(9),
    output: Output {
      address: address.from_script(settings_policy),
      value: from_lovelace(2_000_000)
        |> add(settings_policy, settings_token, 1),
      datum: InlineDatum(
        settings_types.SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}

/// A payout output, tagged with the question token name as inline datum.
pub fn payout(to: Address, lovelace: Int) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(name()),
    reference_script: None,
  }
}

pub fn with_tag(output: Output, tag: ByteArray) -> Output {
  Output { ..output, datum: InlineDatum(tag) }
}

/// A valid transaction creating the question.
pub fn ask_tx() -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [plain_input(seed_ref())],
    reference_inputs: [settings_input()],
    outputs: [question_output(open_datum(), reward + record_ada)],
    mint: from_asset(policy, name(), 1),
  }
}

/// The state of a transaction answering at the given time range, spending a
/// question whose datum and lovelace are given.
pub fn spending(
  datum: AnswerDatum,
  lovelace: Int,
  lower: Int,
  upper: Int,
) -> Transaction {
  Transaction {
    ..placeholder,
    inputs: [question_input(question_ref(), datum, lovelace)],
    validity_range: interval.between(lower, upper),
  }
}

/// A valid transaction answering the open question.
pub fn answer_tx() -> Transaction {
  let upper = event_time + 600_000
  Transaction {
    ..spending(open_datum(), reward + record_ada, event_time + 1000, upper),
    outputs: [
      question_output(answered_datum(upper), reward + record_ada + bond),
    ],
  }
}

/// The moment an answer given at `answered_datum(at)` stops being disputable.
pub fn answered_at() -> Int {
  event_time + 600_000
}

/// A valid transaction settling an unchallenged answer.
pub fn finalise_tx() -> Transaction {
  let lovelace = reward + record_ada + bond
  Transaction {
    ..spending(
      answered_datum(answered_at()),
      lovelace,
      answered_at() + window,
      answered_at() + window + 600_000,
    ),
    outputs: [
      question_output(final_datum(), record_ada),
      payout(answerer(), bond + reward - fee),
      payout(fee_address(), fee),
    ],
  }
}

/// Settings holding the given terms.
pub fn settings_input_with(terms: Terms) -> Input {
  let current: Data = AnswerSettings { terms }
  Input {
    output_reference: ref(9),
    output: Output {
      address: address.from_script(settings_policy),
      value: from_lovelace(2_000_000)
        |> add(settings_policy, settings_token, 1),
      datum: InlineDatum(
        settings_types.SettingsDatum { current, next: None, next_apply: None },
      ),
      reference_script: None,
    },
  }
}
