use aiken/interval
use cardano/address.{Address}
use cardano/assets.{add, from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use standing_answer/bet_mock.{
  fake_question, question_final, question_in, question_ref,
}
use standing_answer/mock
use standing_answer/protection_rules.{validate_spend}
use standing_answer/protection_types.{
  Expire, ProtectionAction, ProtectionDatum, Settle,
}
use standing_answer/types.{No, Verdict, Void, Yes}

const vault_hash = #"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"

const locked = 40_000_000

fn vault_address() -> Address {
  address.from_script(vault_hash)
}

fn vault_ref() -> OutputReference {
  mock.ref(21)
}

fn funder() -> Address {
  mock.requester()
}

fn beneficiary() -> Address {
  mock.other_person()
}

fn deadline() -> Int {
  2_000_000_000
}

fn vault(pays_on: Verdict) -> ProtectionDatum {
  ProtectionDatum {
    question_nft: mock.name(),
    funder: funder(),
    beneficiary: beneficiary(),
    pays_on,
    deadline: deadline(),
  }
}

fn vault_output(datum: ProtectionDatum) -> Output {
  Output {
    address: vault_address(),
    value: from_lovelace(locked),
    datum: InlineDatum(datum),
    reference_script: None,
  }
}

fn vault_input_at(datum: ProtectionDatum, r: OutputReference) -> Input {
  Input { output_reference: r, output: vault_output(datum) }
}

fn paid(to: Address, lovelace: Int) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(vault_ref()),
    reference_script: None,
  }
}

fn run(
  datum: ProtectionDatum,
  action: ProtectionAction,
  tx: Transaction,
) -> Bool {
  validate_spend(mock.policy, datum, action, vault_ref(), tx)
}

fn settling(
  reference: Input,
  outputs: List<Output>,
  datum: ProtectionDatum,
) -> Bool {
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(datum, vault_ref())],
    reference_inputs: [reference],
    outputs,
  }
  run(datum, Settle, tx)
}

fn final_ref(verdict: Verdict) -> Input {
  question_ref(question_final(verdict))
}

// ------------------------------------------------------------------ settle

test yes_pays_the_beneficiary() {
  settling(final_ref(Yes), [paid(beneficiary(), locked)], vault(Yes))
}

test no_pays_the_funder() {
  settling(final_ref(No), [paid(funder(), locked)], vault(Yes))
}

test void_refunds_the_funder() {
  settling(final_ref(Void), [paid(funder(), locked)], vault(Yes))
}

test a_vault_that_pays_on_no_pays_the_beneficiary_on_no() {
  settling(final_ref(No), [paid(beneficiary(), locked)], vault(No))
}

test a_vault_that_pays_on_no_refunds_on_yes() {
  settling(final_ref(Yes), [paid(funder(), locked)], vault(No))
}

test yes_does_not_refund_the_funder() {
  !settling(final_ref(Yes), [paid(funder(), locked)], vault(Yes))
}

test no_does_not_pay_the_beneficiary() {
  !settling(final_ref(No), [paid(beneficiary(), locked)], vault(Yes))
}

test void_does_not_pay_the_beneficiary() {
  !settling(final_ref(Void), [paid(beneficiary(), locked)], vault(Yes))
}

test a_vault_waiting_for_void_never_pays_the_beneficiary() {
  !settling(final_ref(Void), [paid(beneficiary(), locked)], vault(Void)) && settling(
    final_ref(Void),
    [paid(funder(), locked)],
    vault(Void),
  )
}

test an_open_question_pays_nobody() {
  let open = question_ref(question_in(mock.open_datum().state))
  !settling(open, [paid(beneficiary(), locked)], vault(Yes)) && !settling(
    open,
    [paid(funder(), locked)],
    vault(Yes),
  )
}

test an_answered_question_pays_nobody() {
  let answered = question_ref(
    question_in(mock.answered_datum(mock.answered_at()).state),
  )
  !settling(answered, [paid(beneficiary(), locked)], vault(Yes))
}

test a_disputed_question_pays_nobody() {
  let disputed = question_ref(question_in(mock.disputed_datum().state))
  !settling(disputed, [paid(beneficiary(), locked)], vault(Yes))
}

test settling_without_the_question_fails() {
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(vault(Yes), vault_ref())],
    outputs: [paid(beneficiary(), locked)],
  }
  !run(vault(Yes), Settle, tx)
}

test a_copied_question_at_another_address_fails() {
  !settling(
    fake_question(question_final(Yes)),
    [paid(beneficiary(), locked)],
    vault(Yes),
  )
}

test a_question_of_another_name_fails() {
  let other = Input {
    output_reference: mock.question_ref(),
    output: Output {
      ..mock.question_output(question_final(Yes), 106_000_000),
      value: from_lovelace(106_000_000)
        |> add(mock.policy, "another question", 1),
    },
  }
  !settling(other, [paid(beneficiary(), locked)], vault(Yes))
}

test a_question_token_of_another_policy_fails() {
  let other = Input {
    output_reference: mock.question_ref(),
    output: Output {
      ..mock.question_output(question_final(Yes), 106_000_000),
      value: from_lovelace(106_000_000)
        |> add(
            #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
            mock.name(),
            1,
          ),
    },
  }
  !settling(other, [paid(beneficiary(), locked)], vault(Yes))
}

test a_copied_datum_without_the_token_fails() {
  let bare = Input {
    output_reference: mock.question_ref(),
    output: Output {
      ..mock.question_output(question_final(Yes), 106_000_000),
      value: from_lovelace(106_000_000),
    },
  }
  !settling(bare, [paid(beneficiary(), locked)], vault(Yes))
}

test the_question_spent_as_an_input_does_not_count() {
  let datum = vault(Yes)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      vault_input_at(datum, vault_ref()),
      mock.question_input(mock.question_ref(), question_final(Yes), 106_000_000),
    ],
    outputs: [paid(beneficiary(), locked)],
  }
  !run(datum, Settle, tx)
}

test two_references_to_the_question_fail() {
  let datum = vault(Yes)
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(datum, vault_ref())],
    reference_inputs: [
      final_ref(Yes),
      mock.question_input(mock.ref(30), question_final(Yes), 106_000_000),
    ],
    outputs: [paid(beneficiary(), locked)],
  }
  !run(datum, Settle, tx)
}

test a_short_payout_fails() {
  !settling(final_ref(Yes), [paid(beneficiary(), locked - 1)], vault(Yes))
}

test a_payout_without_the_vault_tag_fails() {
  let untagged = Output { ..paid(beneficiary(), locked), datum: InlineDatum(1) }
  !settling(final_ref(Yes), [untagged], vault(Yes))
}

test a_payout_tagged_for_another_vault_fails() {
  let other = Output {
    ..paid(beneficiary(), locked),
    datum: InlineDatum(mock.ref(22)),
  }
  !settling(final_ref(Yes), [other], vault(Yes))
}

test a_payout_to_somebody_else_fails() {
  !settling(final_ref(Yes), [paid(mock.sink_address(), locked)], vault(Yes))
}

test two_payouts_to_the_same_party_add_up() {
  settling(
    final_ref(Yes),
    [paid(beneficiary(), 25_000_000), paid(beneficiary(), 15_000_000)],
    vault(Yes),
  )
}

test a_payout_to_a_pointer_address_fails() {
  let pointer = Address {
    payment_credential: address.VerificationKey(
      #"01010101010101010101010101010101010101010101010101010101",
    ),
    stake_credential: Some(
      address.Pointer {
        slot_number: 1,
        transaction_index: 1,
        certificate_index: 1,
      },
    ),
  }
  let datum = ProtectionDatum { ..vault(Yes), beneficiary: pointer }
  !settling(final_ref(Yes), [paid(pointer, locked)], datum)
}

test a_token_in_the_vault_must_be_paid_out_too() {
  let datum = vault(Yes)
  let held = Output {
    ..vault_output(datum),
    value: from_lovelace(locked) |> add(mock.policy, "junk", 1),
  }
  let tx = Transaction {
    ..placeholder,
    inputs: [Input { output_reference: vault_ref(), output: held }],
    reference_inputs: [final_ref(Yes)],
    outputs: [paid(beneficiary(), locked)],
  }
  let with_token = Transaction {
    ..tx,
    outputs: [
      Output {
        ..paid(beneficiary(), locked),
        value: from_lovelace(locked) |> add(mock.policy, "junk", 1),
      },
    ],
  }
  !run(datum, Settle, tx) && run(datum, Settle, with_token)
}

/// Two vaults on the same question in one transaction: one payout must not
/// satisfy both, and one input at the script is all a spend allows.
test two_vaults_in_one_transaction_fail() {
  let datum = vault(Yes)
  let second = vault_input_at(datum, mock.ref(22))
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(datum, vault_ref()), second],
    reference_inputs: [final_ref(Yes)],
    outputs: [paid(beneficiary(), locked)],
  }
  !run(datum, Settle, tx) && !validate_spend(
    mock.policy,
    datum,
    Settle,
    mock.ref(22),
    tx,
  )
}

test two_vaults_cannot_share_one_payout_even_when_it_is_big_enough() {
  let datum = vault(Yes)
  let tx = Transaction {
    ..placeholder,
    inputs: [
      vault_input_at(datum, vault_ref()),
      vault_input_at(datum, mock.ref(22)),
    ],
    reference_inputs: [final_ref(Yes)],
    outputs: [paid(beneficiary(), 2 * locked)],
  }
  !run(datum, Settle, tx)
}

test the_policy_is_fixed_by_the_script_not_the_datum() {
  // the same transaction under a script built for another answer policy
  let datum = vault(Yes)
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(datum, vault_ref())],
    reference_inputs: [final_ref(Yes)],
    outputs: [paid(beneficiary(), locked)],
  }
  !validate_spend(
    #"dddddddddddddddddddddddddddddddddddddddddddddddddddddddd",
    datum,
    Settle,
    vault_ref(),
    tx,
  )
}

// ------------------------------------------------------------------ expire

fn over() -> Int {
  mock.answer_by + mock.window + 2 * bet_mock.terms().max_court + protection_rules.margin
}

fn expiring(reference: Input, lower: Int, outputs: List<Output>) -> Bool {
  let datum = vault(Yes)
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(datum, vault_ref())],
    reference_inputs: [reference],
    outputs,
    validity_range: interval.after(lower),
  }
  run(datum, Expire, tx)
}

fn open_ref() -> Input {
  question_ref(question_in(mock.open_datum().state))
}

test an_unsettled_question_refunds_the_funder_after_the_deadline() {
  expiring(open_ref(), deadline(), [paid(funder(), locked)])
}

test a_disputed_question_refunds_the_funder_after_the_deadline() {
  expiring(
    question_ref(question_in(mock.disputed_datum().state)),
    deadline(),
    [paid(funder(), locked)],
  )
}

test no_refund_before_the_deadline() {
  !expiring(open_ref(), deadline() - 1, [paid(funder(), locked)])
}

test no_refund_while_the_question_can_still_be_judged() {
  let early = ProtectionDatum { ..vault(Yes), deadline: 1 }
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(early, vault_ref())],
    reference_inputs: [open_ref()],
    outputs: [paid(funder(), locked)],
    validity_range: interval.after(over()),
  }
  let later = Transaction { ..tx, validity_range: interval.after(over() + 1) }
  !run(early, Expire, tx) && run(early, Expire, later)
}

test no_refund_for_an_answered_question() {
  !expiring(
    question_ref(question_in(mock.answered_datum(mock.answered_at()).state)),
    deadline(),
    [paid(funder(), locked)],
  )
}

test no_refund_when_the_settled_record_is_shown() {
  !expiring(final_ref(Yes), deadline(), [paid(funder(), locked)]) && !expiring(
    final_ref(Void),
    deadline(),
    [paid(funder(), locked)],
  )
}

test no_refund_without_the_question() {
  let datum = vault(Yes)
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(datum, vault_ref())],
    outputs: [paid(funder(), locked)],
    validity_range: interval.after(deadline()),
  }
  !run(datum, Expire, tx)
}

test no_refund_on_a_copied_open_question() {
  !expiring(
    fake_question(question_in(mock.open_datum().state)),
    deadline(),
    [paid(funder(), locked)],
  )
}

test a_refund_goes_to_the_funder_only() {
  !expiring(open_ref(), deadline(), [paid(beneficiary(), locked)])
}

test a_refund_needs_a_lower_bound() {
  let datum = vault(Yes)
  let tx = Transaction {
    ..placeholder,
    inputs: [vault_input_at(datum, vault_ref())],
    reference_inputs: [open_ref()],
    outputs: [paid(funder(), locked)],
  }
  !run(datum, Expire, tx)
}
