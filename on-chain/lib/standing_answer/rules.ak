//// Validation logic of the bonded-answer protocol: asking a question,
//// answering it, challenging an answer, and settling it, either unchallenged,
//// by the court's verdict, or by expiry when the court reaches no verdict.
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
use cardano/address.{Address, Credential, Inline, Script, VerificationKey}
use cardano/assets.{
  AssetName, PolicyId, add, from_lovelace, lovelace_of, match, merge,
  quantity_of, tokens,
}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, find_input,
}
use contracts_library/authorization
use contracts_library/dao/types as dao
use contracts_library/dao/utils.{spend_redeemer, token_name_from_ref}
use standing_answer/settings
use standing_answer/types.{
  Action, Answer, AnswerDatum, Answered, CancelAsk, Cancelled, Court, Dispute,
  Disputed,
  Expire, Expired, Final, FinaliseByCourt, FinaliseUnchallenged, No, Open,
  Question, Terms, Unchallenged, Verdict, Void, Yes,
}

pub const max_text_bytes = 256

pub const max_source_bytes = 128

pub const max_void_rule_bytes = 128

pub const max_evidence_bytes = 128

/// A non-zero fee must be at least this, so the fee output (which carries a
/// datum tag) is a valid UTxO.
pub const min_fee = 1_200_000

/// Every credential hash is 28 bytes.
pub const hash_bytes = 28

/// Upper bound for every time value and duration (2^48 milliseconds).
pub const max_millis = 281_474_976_710_656

/// Upper bound for every lovelace amount (the total supply of ADA).
pub const max_amount = 45_000_000_000_000_000

/// The settled record must be able to hold a datum of maximal size.
pub const min_record_ada = 6_000_000

/// The court proposal output may hold only a little more than its minimum.
pub const max_proposal_ada = 5_000_000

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

fn credential_ok(credential: Credential) -> Bool {
  when credential is {
    VerificationKey(hash) -> bytearray.length(hash) == hash_bytes
    Script(hash) -> bytearray.length(hash) == hash_bytes
  }
}

/// An address that a ledger output can really carry and that stays small: a
/// 28-byte payment hash, and either no stake part or an inline 28-byte one.
/// Pointer stake parts are refused.
pub fn address_ok(address: Address) -> Bool {
  credential_ok(address.payment_credential) && when
    address.stake_credential
  is {
    None -> True
    Some(Inline(credential)) -> credential_ok(credential)
    Some(_) -> False
  }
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

/// Every recipient in `dues` is paid at least the sum owed to its address, by
/// outputs tagged with `tag`. Two dues to one address need one output of the
/// combined size.
pub fn pays(
  outputs: List<Output>,
  dues: List<(Address, Int)>,
  tag: ByteArray,
) -> Bool {
  list.all(
    dues,
    fn(due) {
      let (to, _) = due
      let owed = list.foldl(
        dues,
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
      paid_to(outputs, to, tag) >= owed
    },
  )
}

/// The settled record keeps at least `record_ada` and holds nothing but its
/// token on top of lovelace.
fn record_ok(out: Output, own: Own) -> Bool {
  let lovelace = lovelace_of(out.value)
  and {
    lovelace >= own.datum.terms.record_ada,
    match(out.value, from_lovelace(lovelace) |> add(own.hash, own.name, 1), ==),
  }
}

/// Which verdict an effect script stands for.
pub fn verdict_of(terms: Terms, effect: ByteArray) -> Option<Verdict> {
  if effect == terms.effect_yes {
    Some(Yes)
  } else if effect == terms.effect_no {
    Some(No)
  } else if effect == terms.effect_void {
    Some(Void)
  } else {
    None
  }
}

fn terms_ok(terms: Terms) -> Bool {
  and {
    terms.bond > 0,
    terms.bond <= max_amount,
    terms.answer_window > 0,
    terms.answer_window <= max_millis,
    terms.max_court > 0,
    terms.max_court <= max_millis,
    terms.fee_bps >= 0,
    terms.fee_bps <= 10_000,
    terms.max_bet_per_bond_bps >= 0,
    terms.max_bet_per_bond_bps <= max_amount,
    terms.record_ada >= min_record_ada,
    terms.record_ada <= max_amount,
    bytearray.length(terms.effect_yes) == hash_bytes,
    bytearray.length(terms.effect_no) == hash_bytes,
    bytearray.length(terms.effect_void) == hash_bytes,
    terms.effect_yes != terms.effect_no,
    terms.effect_yes != terms.effect_void,
    terms.effect_no != terms.effect_void,
    address_ok(terms.fee_address),
    address_ok(terms.sink_address),
  }
}

fn question_ok(q: Question) -> Bool {
  and {
    q.reward >= 0,
    q.reward <= max_amount,
    q.event_time >= 0,
    q.event_time < q.answer_by,
    q.cancel_by >= 0,
    q.cancel_by <= q.event_time,
    q.answer_by < max_millis,
    bytearray.length(q.text) <= max_text_bytes,
    bytearray.length(q.source) <= max_source_bytes,
    bytearray.length(q.void_rule) <= max_void_rule_bytes,
    address_ok(q.requester),
  }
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
    terms_ok(terms),
    question_ok(q),
    fee_rule_ok(q.reward, terms.fee_bps),
    match(
      out.value,
      from_lovelace(q.reward + terms.record_ada) |> add(policy_id, name, 1),
      ==,
    ),
  }
}

/// A question's token is never burned: a cancelled question keeps its record.
pub fn validate_burn(_tx: Transaction, _policy_id: PolicyId) -> Bool {
  False
}

// ------------------------------------------------------------------ spend

/// Entry point of the spending side. `proposal_policy` is the court's
/// proposal script hash.
pub fn validate_spend(
  action: Action,
  tx: Transaction,
  own_ref: OutputReference,
  proposal_policy: PolicyId,
) -> Bool {
  let own = load_own(tx, own_ref)
  when own.datum.state is {
    Final { .. } -> fail @"a settled question can not be spent"
    _ ->
      when action is {
        CancelAsk -> cancel_ask(own, tx)
        Answer { answer, answerer, evidence_url } ->
          answer_question(own, tx, answer, answerer, evidence_url)
        Dispute -> dispute(own, tx, proposal_policy)
        FinaliseUnchallenged -> finalise_unchallenged(own, tx)
        FinaliseByCourt -> finalise_by_court(own, tx, proposal_policy)
        Expire -> expire(own, tx, proposal_policy)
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

/// Take an unanswered question back. The token stays: the question is
/// recorded as void (cancelled), the reward goes back to the requester, and
/// bets that rely on the question settle as void at once.
fn cancel_ask(own: Own, tx: Transaction) -> Bool {
  expect Open = own.datum.state
  let q = own.datum.question
  let Transaction { validity_range, extra_signatories, withdrawals, .. } = tx
  let before_cancel_by = when validity_range.upper_bound.bound_type is {
    Finite(upper) -> upper < q.cancel_by
    _ -> False
  }
  let after_deadline = when validity_range.lower_bound.bound_type is {
    Finite(lower) -> lower > q.answer_by
    _ -> False
  }
  let (out, next) = continuation(own, tx)
  and {
    before_cancel_by || after_deadline,
    authorization.is_authorized(
      q.requester.payment_credential,
      extra_signatories,
      withdrawals,
    ),
    next == AnswerDatum {
      ..own.datum,
      state: Final { answer: Void, evidence_url: "", how: Cancelled },
    },
    record_ok(out, own),
    paid_to(tx.outputs, q.requester, own.name) >= q.reward,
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
    address_ok(answerer),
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

/// Challenge an answer: add an equal bond and open a court poll in the same
/// transaction. The poll is the proposal minted here, and its datum must list
/// this question's three effects in the order Yes, No, Void.
fn dispute(own: Own, tx: Transaction, proposal_policy: PolicyId) -> Bool {
  expect Answered { answer, answerer, at, evidence_url } = own.datum.state
  let terms = own.datum.terms
  expect Finite(upper) = tx.validity_range.upper_bound.bound_type
  let (out, next) = continuation(own, tx)
  expect Disputed { disputer, .. } = next.state
  expect [Pair(proposal_id, 1)] = tx.mint
    |> tokens(proposal_policy)
    |> dict.to_pairs()
  expect Some(poll) = list.find(
    tx.outputs,
    fn(o) { quantity_of(o.value, proposal_policy, proposal_id) == 1 },
  )
  expect InlineDatum(raw) = poll.datum
  expect poll_datum: dao.ProposalDatum = raw
  expect dao.Draft { cosigning_stake } = poll_datum.status
  let timing = poll_datum.timing_config
  let poll_lovelace = lovelace_of(poll.value)
  and {
    upper < at + terms.answer_window,
    address_ok(disputer),
    next == AnswerDatum {
      ..own.datum,
      state: Disputed {
        answer,
        answerer,
        disputer,
        at,
        evidence_url,
        proposal_id,
      },
    },
    match(out.value, merge(own.output.value, from_lovelace(terms.bond)), ==),
    poll.address == address.from_script(proposal_policy),
    poll.reference_script == None,
    poll_lovelace <= max_proposal_ada,
    match(
      poll.value,
      from_lovelace(poll_lovelace) |> add(proposal_policy, proposal_id, 1),
      ==,
    ),
    poll_datum.results == [terms.effect_yes, terms.effect_no, terms.effect_void],
    cosigning_stake >= poll_datum.thresholds.accept,
    timing.draft_length > 0,
    timing.voting_length > 0,
    timing.tally_length > 0,
    timing.draft_length + timing.voting_length + timing.tally_length <= terms.max_court,
  }
}

fn finalise_unchallenged(own: Own, tx: Transaction) -> Bool {
  expect Answered { answer, answerer, at, evidence_url } = own.datum.state
  let AnswerDatum { question: q, terms, .. } = own.datum
  expect Finite(lower) = tx.validity_range.lower_bound.bound_type
  let (out, next) = continuation(own, tx)
  let fee = fee_of(q.reward, terms.fee_bps)
  and {
    lower >= at + terms.answer_window,
    next == AnswerDatum {
      ..own.datum,
      state: Final { answer, evidence_url, how: Unchallenged },
    },
    record_ok(out, own),
    pays(
      tx.outputs,
      [(answerer, terms.bond + q.reward - fee), (terms.fee_address, fee)],
      own.name,
    ),
  }
}

/// The input that holds the poll of a disputed question, found by its token
/// and address, with the redeemer it is spent with.
fn poll_input(
  tx: Transaction,
  proposal_policy: PolicyId,
  proposal_id: AssetName,
) -> (Input, dao.ProposalRedeemer) {
  expect Some(input) = list.find(
    tx.inputs,
    fn(i) {
      i.output.address.payment_credential == Script(proposal_policy) && quantity_of(
        i.output.value,
        proposal_policy,
        proposal_id,
      ) == 1
    },
  )
  expect closing: dao.ProposalRedeemer = spend_redeemer(
    tx,
    input.output_reference,
  )
  (input, closing)
}

/// Settle by the court's verdict. The poll is spent in this transaction with
/// a declared winner, which the proposal script has already checked against
/// the tally. The winner's effect maps to the verdict.
fn finalise_by_court(
  own: Own,
  tx: Transaction,
  proposal_policy: PolicyId,
) -> Bool {
  expect Disputed { answer, answerer, disputer, evidence_url, proposal_id, .. }
    = own.datum.state
  let AnswerDatum { question: q, terms, .. } = own.datum
  let (_, closing) = poll_input(tx, proposal_policy, proposal_id)
  expect dao.EndProposal{winner: Some(effect)} = closing
  expect Some(verdict) = verdict_of(terms, effect)
  let (out, next) = continuation(own, tx)
  let fee = fee_of(q.reward, terms.fee_bps)
  let winner = if verdict == answer {
    answerer
  } else {
    disputer
  }
  and {
    quantity_of(tx.mint, proposal_policy, proposal_id) == -1,
    next == AnswerDatum {
      ..own.datum,
      state: Final { answer: verdict, evidence_url, how: Court },
    },
    record_ok(out, own),
    pays(
      tx.outputs,
      [(winner, 2 * terms.bond + q.reward - fee), (terms.fee_address, fee)],
      own.name,
    ),
  }
}

/// Settle a question whose court reached no verdict. Either the poll is
/// closed without a winner in this transaction (rejected draft, or ended with
/// no winner), or the poll is gone and the court's time plus a grace period
/// has passed. A failed poll can be closed on its own, without the question,
/// so the second way keeps the question from being stuck forever. The grace
/// period (one more `max_court`) is the time to settle a poll that has a
/// winner. Both bonds go to the sink, the reward goes back to the requester,
/// and the question is recorded as void.
fn expire(own: Own, tx: Transaction, proposal_policy: PolicyId) -> Bool {
  expect Disputed { at, evidence_url, proposal_id, .. } = own.datum.state
  let AnswerDatum { question: q, terms, .. } = own.datum
  let poll_present = list.any(
    tx.inputs,
    fn(i) {
      i.output.address.payment_credential == Script(proposal_policy) && quantity_of(
        i.output.value,
        proposal_policy,
        proposal_id,
      ) == 1
    },
  )
  let proven = if poll_present {
    let (_, closing) = poll_input(tx, proposal_policy, proposal_id)
    let failed = when closing is {
      dao.RejectDraft -> True
      dao.EndProposal { winner: None } -> True
      _ -> False
    }
    failed && quantity_of(tx.mint, proposal_policy, proposal_id) == -1
  } else {
    when tx.validity_range.lower_bound.bound_type is {
      Finite(lower) -> lower >= at + terms.answer_window + 2 * terms.max_court
      _ -> False
    }
  }
  let (out, next) = continuation(own, tx)
  and {
    proven,
    next == AnswerDatum {
      ..own.datum,
      state: Final { answer: Void, evidence_url, how: Expired },
    },
    record_ok(out, own),
    pays(
      tx.outputs,
      [(terms.sink_address, 2 * terms.bond), (q.requester, q.reward)],
      own.name,
    ),
  }
}
