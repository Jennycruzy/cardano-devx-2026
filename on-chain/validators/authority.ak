use cardano/address.{Credential, Script}
use cardano/assets.{PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction, placeholder}
use contracts_library/withdraw_zero.{accept_registration}
use standing_answer/mock
use standing_answer/read
use standing_answer/types.{
  AnswerDatum, Final, No, Unchallenged, Verdict, Void, Yes,
}

/// A credential that vouches for one result of one question. A market that
/// needs an "authority" credential for an outcome sets it to this script's
/// hash; a withdrawal of zero from it succeeds only in a transaction that
/// references the settled question with exactly this result.
///
/// Parameters:
/// - `answer_policy`: the answer script (and token policy) the question is from;
/// - `question_nft`: the name of the question's token;
/// - `outcome`: the result this instance stands for.
validator authority(
  answer_policy: PolicyId,
  question_nft: ByteArray,
  outcome: Verdict,
) {
  withdraw(_redeemer: Data, _account: Credential, self: Transaction) {
    read.settled_with(
      answer_policy,
      question_nft,
      outcome,
      self.reference_inputs,
    )
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}

// ------------------------------------------------------------------ tests

fn withdrawing(
  outcome: Verdict,
  tx: Transaction,
  policy: PolicyId,
  nft: ByteArray,
) -> Bool {
  authority.withdraw(policy, nft, outcome, Void, Script(#"01"), tx)
}

fn referencing(datum: AnswerDatum) -> Transaction {
  Transaction {
    ..placeholder,
    reference_inputs: [
      mock.question_input(mock.question_ref(), datum, 7_000_000),
    ],
  }
}

fn settled(answer: Verdict) -> AnswerDatum {
  AnswerDatum {
    ..mock.final_datum(),
    state: Final { answer, evidence_url: "", how: Unchallenged },
  }
}

test authority_passes_with_the_right_outcome() {
  withdrawing(Yes, referencing(settled(Yes)), mock.policy, mock.name()) && withdrawing(
    No,
    referencing(settled(No)),
    mock.policy,
    mock.name(),
  ) && withdrawing(Void, referencing(settled(Void)), mock.policy, mock.name())
}

test authority_refuses_another_outcome() {
  !withdrawing(No, referencing(settled(Yes)), mock.policy, mock.name()) && !withdrawing(
    Void,
    referencing(settled(Yes)),
    mock.policy,
    mock.name(),
  ) && !withdrawing(Yes, referencing(settled(No)), mock.policy, mock.name())
}

test authority_refuses_an_unsettled_question() {
  !withdrawing(Yes, referencing(mock.open_datum()), mock.policy, mock.name()) && !withdrawing(
    Yes,
    referencing(mock.answered_datum(mock.answered_at())),
    mock.policy,
    mock.name(),
  ) && !withdrawing(
    Yes,
    referencing(mock.disputed_datum()),
    mock.policy,
    mock.name(),
  )
}

test authority_refuses_without_a_reference() {
  !withdrawing(Yes, placeholder, mock.policy, mock.name())
}

test authority_refuses_another_question() {
  !withdrawing(Yes, referencing(settled(Yes)), mock.policy, "another question")
}

test authority_refuses_another_policy() {
  !withdrawing(
    Yes,
    referencing(settled(Yes)),
    #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    mock.name(),
  )
}

test authority_ignores_the_wrong_kind_of_input() {
  // the settled record spent as an input, not read as a reference
  let tx = Transaction {
    ..placeholder,
    inputs: [mock.question_input(mock.question_ref(), settled(Yes), 7_000_000)],
  }
  !withdrawing(Yes, tx, mock.policy, mock.name())
}

test authority_refuses_two_claimants() {
  let tx = Transaction {
    ..placeholder,
    reference_inputs: [
      mock.question_input(mock.question_ref(), settled(Yes), 7_000_000),
      mock.question_input(mock.ref(5), settled(Yes), 7_000_000),
    ],
  }
  !withdrawing(Yes, tx, mock.policy, mock.name())
}
