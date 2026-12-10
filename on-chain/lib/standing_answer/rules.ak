//// Validation logic of the bonded-answer protocol: asking a question,
//// answering it, and settling an answer nobody challenged.
////
//// Rules that hold for every spend:
//// - the spent UTxO holds exactly one question token;
//// - exactly one input of the transaction sits at the answer script;
//// - outputs are found by token or by address and tag, never by position;
//// - a question in its final state can never be spent.

use aiken/collection/dict
use aiken/collection/list
use aiken/interval.{Finite}
use aiken/primitive/bytearray
use cardano/address.{Address, Script}
use cardano/assets.{
  AssetName, PolicyId, add, from_lovelace, lovelace_of, match, merge,
  quantity_of, tokens,
}
use cardano/transaction.{
  InlineDatum, Output, OutputReference, Transaction, find_input,
}
use contracts_library/authorization
use contracts_library/dao/utils.{token_name_from_ref}
use standing_answer/settings
use standing_answer/types.{
  Action, Answer, AnswerDatum, Answered, CancelAsk, Dispute, Expire, Final,
  FinaliseByCourt, FinaliseUnchallenged, Open, Unchallenged, Verdict,
}

pub const max_text_bytes = 256

pub const max_source_bytes = 128

pub const max_void_rule_bytes = 128

pub const max_evidence_bytes = 128

/// A non-zero fee must be at least this, so the fee output is a valid UTxO.
pub const min_fee = 1_000_000

/// The question UTxO as seen by the spend handler.
pub type Own {
  hash: PolicyId,
  name: AssetName,
  output: Output,
  datum: AnswerDatum,
}

/// Fee owed on a reward.
pub fn fee_of(reward: Int, fee_bps: Int) -> Int {
  reward * fee_bps / 10_000
}

/// A fee is either zero or large enough to be an output of its own.
pub fn fee_rule_ok(reward: Int, fee_bps: Int) -> Bool {
  let fee = fee_of(reward, fee_bps)
  fee == 0 || fee >= min_fee
}

/// Lovelace paid to `address` by outputs tagged with `tag` as inline datum.
/// Payouts are matched by address and tag, so one output can never be counted
/// for two questions or two recipients.
pub fn paid_to(outputs: List<Output>, address: Address, tag: ByteArray) -> Int {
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

// ------------------------------------------------------------------- mint

/// Create a question.
pub fn validate_ask(
  tx: Transaction,
  policy_id: PolicyId,
  seed_ref: OutputReference,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Bool {
  let Transaction { inputs, outputs, mint, .. } = tx
  expect [Pair(name, 1)] = mint
    |> tokens(policy_id)
    |> dict.to_pairs()
  let terms = settings.read_terms(tx, settings_policy, settings_token_name)
  expect Some(out) = list.find(
    outputs,
    fn(o) { quantity_of(o.value, policy_id, name) == 1 },
  )
  expect InlineDatum(raw) = out.datum
  expect datum: AnswerDatum = raw
  let q = datum.question
  and {
    name == token_name_from_ref(seed_ref),
    list.any(inputs, fn(i) { i.output_reference == seed_ref }),
    out.address == address.from_script(policy_id),
    out.reference_script == None,
    datum.state == Open,
    datum.terms == terms,
    q.reward >= 0,
    q.event_time < q.answer_by,
    bytearray.length(q.text) <= max_text_bytes,
    bytearray.length(q.source) <= max_source_bytes,
    bytearray.length(q.void_rule) <= max_void_rule_bytes,
    fee_rule_ok(q.reward, terms.fee_bps),
    match(
      out.value,
      from_lovelace(q.reward + terms.record_ada) |> add(policy_id, name, 1),
      ==,
    ),
  }
}

/// Burning is only allowed to remove tokens, and only a spend of a question
/// UTxO can release one.
pub fn validate_burn(tx: Transaction, policy_id: PolicyId) -> Bool {
  tx.mint
    |> tokens(policy_id)
    |> dict.to_pairs()
    |> list.all(fn(Pair(_, amount)) { amount < 0 })
}

// ------------------------------------------------------------------ spend

/// Entry point of the spending side.
pub fn validate_spend(
  action: Action,
  tx: Transaction,
  own_ref: OutputReference,
) -> Bool {
  let own = load_own(tx, own_ref)
  when own.datum.state is {
    Final { .. } -> fail @"a settled question can not be spent"
    _ ->
      when action is {
        CancelAsk -> cancel_ask(own, tx)
        Answer { answer, answerer, evidence_url } ->
          answer_question(own, tx, answer, answerer, evidence_url)
        FinaliseUnchallenged -> finalise_unchallenged(own, tx)
        Dispute -> fail @"disputes are not enabled"
        FinaliseByCourt -> fail @"court settlement is not enabled"
        Expire -> fail @"expiry is not enabled"
      }
  }
}

fn load_own(tx: Transaction, own_ref: OutputReference) -> Own {
  expect Some(input) = find_input(tx.inputs, own_ref)
  let output = input.output
  expect Script(hash) = output.address.payment_credential
  expect [Pair(name, 1)] = output.value
    |> tokens(hash)
    |> dict.to_pairs()
  expect
    1 == list.count(
      tx.inputs,
      fn(i) { i.output.address.payment_credential == Script(hash) },
    )
  expect InlineDatum(raw) = output.datum
  expect datum: AnswerDatum = raw
  Own { hash, name, output, datum }
}

/// The output that carries the question token onwards, with its datum. It sits
/// at the same full address as the input and has no reference script.
fn continuation(own: Own, tx: Transaction) -> (Output, AnswerDatum) {
  expect Some(out) = list.find(
    tx.outputs,
    fn(o) { quantity_of(o.value, own.hash, own.name) == 1 },
  )
  expect out.address == own.output.address
  expect out.reference_script == None
  expect InlineDatum(raw) = out.datum
  expect datum: AnswerDatum = raw
  (out, datum)
}

fn cancel_ask(own: Own, tx: Transaction) -> Bool {
  expect Open = own.datum.state
  let q = own.datum.question
  let Transaction { validity_range, extra_signatories, withdrawals, .. } = tx
  let before_event = when validity_range.upper_bound.bound_type is {
    Finite(upper) -> upper < q.event_time
    _ -> False
  }
  let after_deadline = when validity_range.lower_bound.bound_type is {
    Finite(lower) -> lower > q.answer_by
    _ -> False
  }
  expect [Pair(burned, -1)] = tx.mint
    |> tokens(own.hash)
    |> dict.to_pairs()
  and {
    before_event || after_deadline,
    authorization.is_authorized(
      q.requester.payment_credential,
      extra_signatories,
      withdrawals,
    ),
    burned == own.name,
    paid_to(tx.outputs, q.requester, own.name) >= lovelace_of(own.output.value),
  }
}

fn answer_question(
  own: Own,
  tx: Transaction,
  answer: Verdict,
  answerer: Address,
  evidence_url: ByteArray,
) -> Bool {
  expect Open = own.datum.state
  let q = own.datum.question
  expect Finite(lower) = tx.validity_range.lower_bound.bound_type
  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  let (out, next) = continuation(own, tx)
  and {
    lower >= q.event_time,
    upper <= q.answer_by,
    bytearray.length(evidence_url) <= max_evidence_bytes,
    next == AnswerDatum {
      ..own.datum,
      state: Answered { answer, answerer, at: upper, evidence_url },
    },
    match(
      out.value,
      merge(own.output.value, from_lovelace(own.datum.terms.bond)),
      ==,
    ),
  }
}

fn finalise_unchallenged(own: Own, tx: Transaction) -> Bool {
  expect Answered { answer, answerer, at, evidence_url } = own.datum.state
  let AnswerDatum { question: q, terms, .. } = own.datum
  expect Finite(lower) = tx.validity_range.lower_bound.bound_type
  let (out, next) = continuation(own, tx)
  let fee = fee_of(q.reward, terms.fee_bps)
  let owed = terms.bond + q.reward - fee
  let paid_answerer = paid_to(tx.outputs, answerer, own.name)
  let payouts_ok = if answerer == terms.fee_address {
    paid_answerer >= owed + fee
  } else {
    paid_answerer >= owed && paid_to(tx.outputs, terms.fee_address, own.name) >= fee
  }
  and {
    lower >= at + terms.answer_window,
    next == AnswerDatum {
      ..own.datum,
      state: Final { answer, evidence_url, how: Unchallenged },
    },
    match(
      out.value,
      from_lovelace(terms.record_ada) |> add(own.hash, own.name, 1),
      ==,
    ),
    payouts_ok,
  }
}
