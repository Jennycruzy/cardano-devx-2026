//// Attacks that were shown to work against an earlier version, kept as tests
//// that must now fail. Each pairs a passing baseline with one changed thing.

use aiken/cbor
use aiken/math
use aiken/primitive/bytearray
use cardano/address.{Address, Inline, Pointer, VerificationKey}
use cardano/transaction.{Transaction}
use standing_answer/mock.{
  answer_tx, answered_at, ask_tx, bond, event_time, fee_address,
  open_datum, policy, question, question_output, question_ref, record_ada,
  reward, seed_ref, settings_policy, settings_token, spending, terms, window,
}
use standing_answer/rules.{fee_of, validate_ask}
use standing_answer/rules
use standing_answer/types.{
  Answer, AnswerDatum, Answered, Final, FinaliseUnchallenged, Question, Terms,
  Unchallenged, Yes,
}

fn big(n: Int) -> ByteArray {
  if n <= 1 {
    #"78"
  } else {
    let half = big(n / 2)
    bytearray.concat(half, half)
  }
}

fn spend(action: types.Action, tx: Transaction) -> Bool {
  rules.validate_spend(action, tx, question_ref(), mock.proposal_policy)
}

fn answer_as(who: Address) -> Bool {
  let upper = event_time + 600_000
  let datum =
    AnswerDatum {
      ..open_datum(),
      state: Answered {
        answer: Yes,
        answerer: who,
        at: upper,
        evidence_url: "e",
      },
    }
  let tx =
    Transaction {
      ..answer_tx(),
      outputs: [question_output(datum, reward + record_ada + bond)],
    }
  spend(Answer { answer: Yes, answerer: who, evidence_url: "e" }, tx)
}

test answerer_baseline_works() {
  answer_as(mock.answerer())
}

test unpayable_answerer_fails() fail {
  answer_as(
    Address {
      payment_credential: VerificationKey(#""),
      stake_credential: None,
    },
  )
}

test pointer_answerer_fails() fail {
  answer_as(
    Address {
      payment_credential: VerificationKey(
        #"02020202020202020202020202020202020202020202020202020202",
      ),
      stake_credential: Some(
        Pointer { slot_number: -1, transaction_index: -1, certificate_index: -1 },
      ),
    },
  )
}

test bloated_answerer_fails() fail {
  let h = big(8192)
  bytearray.length(h) == 8192 && answer_as(
    Address { payment_credential: VerificationKey(h), stake_credential: None },
  )
}

fn ask_with(q: Question) -> Bool {
  let datum = AnswerDatum { ..open_datum(), question: q }
  let out = question_output(datum, q.reward + record_ada)
  validate_ask(
    Transaction { ..ask_tx(), outputs: [out] },
    policy,
    seed_ref(),
    settings_policy,
    settings_token,
  )
}

test requester_baseline_works() {
  ask_with(question())
}

test bloated_requester_fails() fail {
  ask_with(
    Question {
      ..question(),
      requester: Address {
        payment_credential: VerificationKey(big(8192)),
        stake_credential: Some(Inline(VerificationKey(big(4096)))),
      },
    },
  )
}

test bloated_deadline_fails() fail {
  let huge = math.pow(2, 60000)
  let q = Question { ..question(), answer_by: huge }
  bytearray.length(cbor.serialise(q)) > 7000 && ask_with(q)
}

test bloated_negative_event_time_fails() fail {
  let huge = math.pow(2, 60000)
  let q = Question { ..question(), event_time: -huge }
  bytearray.length(cbor.serialise(q)) > 7000 && ask_with(q)
}

fn ask_with_terms(bad: Terms) -> Bool {
  let d = AnswerDatum { ..open_datum(), terms: bad }
  validate_ask(
    Transaction {
      ..ask_tx(),
      reference_inputs: [mock.settings_input_with(bad)],
      outputs: [question_output(d, reward + bad.record_ada)],
    },
    policy,
    seed_ref(),
    settings_policy,
    settings_token,
  )
}

test negative_bond_fails() fail {
  ask_with_terms(Terms { ..terms(), bond: -50_000_000 })
}

// A question at the allowed byte caps. Its settled record needs the most
// lovelace; the floor on `record_ada` must cover it.
fn max_question() -> Question {
  let key = #"01010101010101010101010101010101010101010101010101010101"
  Question {
    ..question(),
    text: big(256),
    source: big(128),
    void_rule: big(128),
    requester: Address {
      payment_credential: VerificationKey(key),
      stake_credential: Some(Inline(VerificationKey(key))),
    },
  }
}

fn max_settle(record_lovelace: Int) -> (Bool, Int) {
  let q = max_question()
  let ev = big(128)
  let who = max_question().requester
  let input_datum =
    AnswerDatum {
      question: q,
      terms: terms(),
      state: Answered {
        answer: Yes,
        answerer: who,
        at: answered_at(),
        evidence_url: ev,
      },
    }
  let final =
    AnswerDatum {
      question: q,
      terms: terms(),
      state: Final { answer: Yes, evidence_url: ev, how: Unchallenged },
    }
  let fee = fee_of(reward, terms().fee_bps)
  let tx =
    Transaction {
      ..spending(
        input_datum,
        reward + record_ada + bond,
        answered_at() + window,
        answered_at() + window + 1000,
      ),
      outputs: [
        question_output(final, record_lovelace),
        mock.payout(who, bond + reward - fee),
        mock.payout(fee_address(), fee),
      ],
    }
  // datum bytes + 29 (script address) + 72 (coin + policy + name) + 12 framing
  let size = bytearray.length(cbor.serialise(final)) + 113
  (spend(FinaliseUnchallenged, tx), ( 160 + size ) * 4310)
}

test max_size_record_fits_in_record_ada() {
  let (ok, min_utxo) = max_settle(record_ada)
  ok && min_utxo <= record_ada
}

test max_size_record_may_be_topped_up() {
  let (ok, _) = max_settle(record_ada + 1_000_000)
  ok
}

test max_size_record_below_record_ada_fails() fail {
  let (ok, _) = max_settle(record_ada - 1)
  ok
}

test real_oversized_evidence_fails() fail {
  let ev = bytearray.push(big(128), 1)
  let who = mock.answerer()
  let upper = event_time + 600_000
  let datum =
    AnswerDatum {
      ..open_datum(),
      state: Answered {
        answer: Yes,
        answerer: who,
        at: upper,
        evidence_url: ev,
      },
    }
  spend(
    Answer { answer: Yes, answerer: who, evidence_url: ev },
    Transaction {
      ..answer_tx(),
      outputs: [question_output(datum, reward + record_ada + bond)],
    },
  )
}
