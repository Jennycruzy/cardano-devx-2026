//// Property tests for the court: which verdict an effect stands for, and
//// where the money goes when a question is settled by the court or expires.

use aiken/fuzz
use cardano/address.{Address}
use cardano/assets.{lovelace_of}
use cardano/transaction.{Output, Spend, Transaction}
use contracts_library/dao/types as dao
use standing_answer/mock.{
  action_data, answerer, as_data, disputed_datum, effect_of, fee_address,
  other_person, payout, proposal_policy, proposal_ref, question_input,
  question_output, question_ref, requester, sink_address, tally_poll, terms,
}
use standing_answer/rules.{fee_of, paid_to, validate_spend, verdict_of}
use standing_answer/types.{
  Action, AnswerDatum, Court, Expire, Expired, Final, FinaliseByCourt, No,
  Question, Terms, Verdict, Void, Yes,
}

fn verdict_from(n: Int) -> Verdict {
  if n == 0 {
    Yes
  } else if n == 1 {
    No
  } else {
    Void
  }
}

/// Every effect hash stands for exactly its own verdict.
test prop_effect_hash_maps_to_its_verdict(n via fuzz.int_between(0, 2)) {
  let verdict = verdict_from(n)
  verdict_of(terms(), effect_of(verdict)) == Some(verdict)
}

/// A hash that is none of the three effects stands for no verdict.
test prop_unknown_hash_maps_to_no_verdict(h via fuzz.bytearray_between(0, 40)) {
  let t = terms()
  if h == t.effect_yes || h == t.effect_no || h == t.effect_void {
    True
  } else {
    verdict_of(t, h) == None
  }
}

fn money() -> Fuzzer<(Int, Int, Int)> {
  fuzz.tuple3(
    fuzz.int_between(0, 1_000_000_000_000),
    fuzz.int_between(1_000_000, 10_000_000_000),
    fuzz.int_between(0, 10_000),
  )
}

/// A disputed question with the given money, settled with `outputs`.
fn court_case(
  reward: Int,
  bond: Int,
  bps: Int,
  closing: dao.ProposalRedeemer,
  action: Action,
  outputs: List<Output>,
) -> (Transaction, AnswerDatum, Int) {
  let t = Terms { ..terms(), bond, fee_bps: bps }
  let q = Question { ..mock.question(), reward }
  let input_datum = AnswerDatum {
    question: q,
    terms: t,
    state: disputed_datum().state,
  }
  let lovelace = reward + t.record_ada + 2 * bond
  let tx = mock.court_tx(closing, action, mock.tally_poll(), outputs)
  (
    Transaction {
      ..tx,
      inputs: [
        question_input(question_ref(), input_datum, lovelace),
        tally_poll(),
      ],
      redeemers: [
        Pair(Spend(proposal_ref()), as_data(closing)),
        Pair(Spend(question_ref()), action_data(action)),
      ],
    },
    input_datum,
    lovelace,
  )
}

fn final_with(
  input: AnswerDatum,
  verdict: Verdict,
  how: types.Resolution,
) -> Output {
  question_output(
    AnswerDatum {
      ..input,
      state: Final {
        answer: verdict,
        evidence_url: "https://example.org/evidence/1",
        how,
      },
    },
    input.terms.record_ada,
  )
}

fn total(outputs: List<Output>) -> Int {
  when outputs is {
    [] -> 0
    [o, ..rest] -> lovelace_of(o.value) + total(rest)
  }
}

fn winner_of(verdict: Verdict) -> Address {
  if verdict == Yes {
    answerer()
  } else {
    other_person()
  }
}

fn court_settlement(
  reward: Int,
  bond: Int,
  bps: Int,
  verdict: Verdict,
  winner: Address,
  short: Int,
) -> (Bool, Int, Int) {
  let fee = fee_of(reward, bps)
  let (_, input_datum, lovelace) = court_case(
    reward,
    bond,
    bps,
    dao.EndProposal { winner: None },
    FinaliseByCourt,
    [],
  )
  let outputs = [
    final_with(input_datum, verdict, Court),
    payout(winner, 2 * bond + reward - fee - short),
    payout(fee_address(), fee),
  ]
  let (tx, _, _) = court_case(
    reward,
    bond,
    bps,
    dao.EndProposal { winner: Some(effect_of(verdict)) },
    FinaliseByCourt,
    outputs,
  )
  (
    validate_spend(FinaliseByCourt, tx, question_ref(), proposal_policy),
    total(outputs),
    lovelace,
  )
}

/// Court payout conservation: every lovelace of the question goes to the
/// winner, the fee address or the record, and the settlement is accepted.
test prop_court_settlement_conserves_value(
  ((reward, bond, bps), n) via fuzz.tuple(money(), fuzz.int_between(0, 2)),
) {
  let verdict = verdict_from(n)
  let (ok, out, in_) = court_settlement(
    reward,
    bond,
    bps,
    verdict,
    winner_of(verdict),
    0,
  )
  ok && out == in_
}

/// Paying the winner even one lovelace short is refused.
test prop_court_underpaying_the_winner_fails(
  ((reward, bond, bps), n, short) via fuzz.tuple3(
    money(),
    fuzz.int_between(0, 2),
    fuzz.int_between(1, 1_000_000),
  ),
) {
  let verdict = verdict_from(n)
  let (ok, _, _) = court_settlement(
    reward,
    bond,
    bps,
    verdict,
    winner_of(verdict),
    short,
  )
  !ok
}

/// Paying the side the court ruled against is refused.
test prop_court_paying_the_loser_fails(
  ((reward, bond, bps), n) via fuzz.tuple(money(), fuzz.int_between(0, 2)),
) {
  let verdict = verdict_from(n)
  let loser = if verdict == Yes {
    other_person()
  } else {
    answerer()
  }
  let (ok, _, _) = court_settlement(reward, bond, bps, verdict, loser, 0)
  !ok
}

/// Expiry conservation: both bonds to the sink, the reward back to the
/// requester, the record keeps its lovelace, and nobody involved is paid.
test prop_expiry_conserves_value((reward, bond, bps) via money()) {
  let (_, input_datum, lovelace) = court_case(
    reward,
    bond,
    bps,
    dao.EndProposal { winner: None },
    Expire,
    [],
  )
  let outputs = [
    final_with(input_datum, Void, Expired),
    payout(sink_address(), 2 * bond),
    payout(requester(), reward),
  ]
  let (tx, _, _) = court_case(
    reward,
    bond,
    bps,
    dao.EndProposal { winner: None },
    Expire,
    outputs,
  )
  validate_spend(Expire, tx, question_ref(), proposal_policy) && total(outputs) == lovelace && paid_to(
    outputs,
    answerer(),
    mock.name(),
  ) == 0 && paid_to(outputs, other_person(), mock.name()) == 0
}

/// A sink that pays less than both bonds is refused.
test prop_expiry_underpaying_the_sink_fails(
  ((reward, bond, bps), short) via fuzz.tuple(
    money(),
    fuzz.int_between(1, 1_000_000),
  ),
) {
  let (_, input_datum, _) = court_case(
    reward,
    bond,
    bps,
    dao.EndProposal { winner: None },
    Expire,
    [],
  )
  let outputs = [
    final_with(input_datum, Void, Expired),
    payout(sink_address(), 2 * bond - short),
    payout(requester(), reward),
  ]
  let (tx, _, _) = court_case(
    reward,
    bond,
    bps,
    dao.EndProposal { winner: None },
    Expire,
    outputs,
  )
  !validate_spend(Expire, tx, question_ref(), proposal_policy)
}
