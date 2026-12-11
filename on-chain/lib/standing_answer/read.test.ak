use cardano/address
use cardano/assets.{add, from_lovelace}
use cardano/transaction.{InlineDatum, Input, NoDatum, Output}
use standing_answer/mock.{
  answered_at, answered_datum, bond, final_datum, name, plain_input, policy,
  question_input, question_output, question_ref, record_ada, ref, reward,
}
use standing_answer/read.{has_final, read_final, read_question}
use standing_answer/types.{AnswerDatum, Final, No, Unchallenged, Void, Yes}

fn final_input() -> Input {
  question_input(question_ref(), final_datum(), reward + record_ada)
}

test read_final_returns_the_verdict() {
  read_final(policy, name(), [final_input()]) == Some(Yes)
}

test read_final_returns_other_verdicts() {
  let datum = AnswerDatum {
    ..final_datum(),
    state: Final { answer: No, evidence_url: "", how: Unchallenged },
  }
  let i = question_input(question_ref(), datum, reward + record_ada)
  let v = AnswerDatum {
    ..final_datum(),
    state: Final { answer: Void, evidence_url: "", how: Unchallenged },
  }
  let j = question_input(question_ref(), v, reward + record_ada)
  read_final(policy, name(), [i]) == Some(No) && read_final(policy, name(), [j]) == Some(
    Void,
  )
}

test read_final_other_inputs_are_ignored() {
  read_final(policy, name(), [plain_input(ref(7)), final_input()]) == Some(Yes)
}

test read_final_wrong_policy_fails() {
  read_final(
    #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    name(),
    [final_input()],
  ) == None
}

test read_final_wrong_address_fails() {
  // the token under the right policy, but held at some other address
  let i = Input {
    output_reference: question_ref(),
    output: Output {
      ..question_output(final_datum(), reward + record_ada),
      address: address.from_verification_key(
        #"09090909090909090909090909090909090909090909090909090909",
      ),
    },
  }
  read_final(policy, name(), [i]) == None
}

test read_final_other_script_address_fails() {
  let i = Input {
    output_reference: question_ref(),
    output: Output {
      ..question_output(final_datum(), reward + record_ada),
      address: address.from_script(
        #"09090909090909090909090909090909090909090909090909090909",
      ),
    },
  }
  read_final(policy, name(), [i]) == None
}

test read_final_not_final_fails() {
  let open = question_input(
    question_ref(),
    mock.open_datum(),
    reward + record_ada,
  )
  let answered = question_input(
    question_ref(),
    answered_datum(answered_at()),
    reward + record_ada + bond,
  )
  let disputed = question_input(
    question_ref(),
    mock.disputed_datum(),
    reward + record_ada,
  )
  read_final(policy, name(), [open]) == None && read_final(
    policy,
    name(),
    [answered],
  ) == None && read_final(policy, name(), [disputed]) == None
}

test read_final_nft_absent_fails() {
  let no_token = Input {
    output_reference: question_ref(),
    output: Output {
      ..question_output(final_datum(), reward + record_ada),
      value: from_lovelace(reward + record_ada),
    },
  }
  read_final(policy, name(), [no_token]) == None
}

test read_final_other_question_fails() {
  read_final(policy, "some other question", [final_input()]) == None
}

test read_final_no_references_fails() {
  read_final(policy, name(), []) == None
}

test read_final_two_candidates_fails() {
  // two inputs claim the same token: nothing is read
  let second = question_input(ref(5), final_datum(), reward + record_ada)
  read_final(policy, name(), [final_input(), second]) == None
}

test read_final_two_tokens_in_one_input_fails() {
  // one output that holds two of the question token is not a question
  let i = Input {
    output_reference: question_ref(),
    output: Output {
      ..question_output(final_datum(), reward + record_ada),
      value: from_lovelace(reward + record_ada) |> add(policy, name(), 2),
    },
  }
  read_final(policy, name(), [i]) == None
}

test read_final_no_datum_fails() {
  let i = Input {
    output_reference: question_ref(),
    output: Output {
      ..question_output(final_datum(), reward + record_ada),
      datum: NoDatum,
    },
  }
  read_final(policy, name(), [i]) == None
}

test read_final_token_of_other_name_fails() {
  // a token with a different name under the same policy is another question
  let i = Input {
    output_reference: question_ref(),
    output: Output {
      ..question_output(final_datum(), reward + record_ada),
      value: from_lovelace(reward + record_ada) |> add(policy, "x", 1),
      datum: InlineDatum(final_datum()),
    },
  }
  read_final(policy, name(), [i]) == None
}

test read_question_returns_unsettled_state() {
  let open = question_input(
    question_ref(),
    mock.open_datum(),
    reward + record_ada,
  )
  read_question(policy, name(), [open]) == Some(mock.open_datum())
}

test has_final_sees_a_settled_record() {
  has_final(policy, name(), [final_input()]) && !has_final(
    policy,
    "other",
    [final_input()],
  )
}

test has_final_ignores_unsettled() {
  let open = question_input(
    question_ref(),
    mock.open_datum(),
    reward + record_ada,
  )
  !has_final(policy, name(), [open])
}

test has_final_sees_final_beside_a_duplicate() {
  let open = question_input(ref(5), mock.open_datum(), reward + record_ada)
  has_final(policy, name(), [open, final_input()])
}
