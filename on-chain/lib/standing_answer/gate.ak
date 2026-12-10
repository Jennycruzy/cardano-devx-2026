//// A one-time authorisation. The gate approves only a transaction that
//// spends one chosen output. An output can be spent once, so the gate can
//// approve exactly one transaction, ever.
////
//// The court's settings use it as their only authority. The transaction that
//// launches them spends the chosen output and so passes; after that nothing
//// can pass, and the court's rules can never be changed.

use aiken/collection/list
use cardano/address
use cardano/assets
use cardano/transaction.{Input, NoDatum, Output, OutputReference, Transaction}

pub fn spends(tx: Transaction, seed: OutputReference) -> Bool {
  list.any(tx.inputs, fn(input) { input.output_reference == seed })
}

test spends_the_chosen_output() {
  let seed = OutputReference { transaction_id: #"01", output_index: 0 }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: seed,
        output: Output {
          address: address.from_verification_key(#"aa"),
          value: assets.from_lovelace(2_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
  }
  spends(tx, seed)
}

test refuses_a_transaction_without_the_output() {
  let seed = OutputReference { transaction_id: #"01", output_index: 0 }
  let other = OutputReference { transaction_id: #"01", output_index: 1 }
  let tx = Transaction {
    ..transaction.placeholder,
    inputs: [
      Input {
        output_reference: other,
        output: Output {
          address: address.from_verification_key(#"aa"),
          value: assets.from_lovelace(2_000_000),
          datum: NoDatum,
          reference_script: None,
        },
      },
    ],
  }
  !spends(tx, seed)
}
