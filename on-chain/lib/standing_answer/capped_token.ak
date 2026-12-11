//// The token whose holders form a test court. Its whole supply is made once,
//// in the one transaction that spends a chosen output, so no one can ever
//// mint more and the cap is the supply. It can not be burned either: the
//// only transaction this policy approves is that one mint.

use aiken/collection/dict
use aiken/collection/list
use cardano/address
use cardano/assets.{PolicyId}
use cardano/transaction.{
  Input, NoDatum, Output, OutputReference, Transaction, placeholder,
}

/// The name of the token: "tCOURT".
pub const token_name = #"74434f555254"

/// A transaction may mint under `policy` only when it spends `seed` and mints
/// exactly `cap` of the one token `token_name`, nothing else under the policy.
pub fn mints_cap_once(
  tx: Transaction,
  policy: PolicyId,
  seed: OutputReference,
  cap: Int,
) -> Bool {
  let spends_seed =
    list.any(tx.inputs, fn(input) { input.output_reference == seed })
  let minted = assets.tokens(tx.mint, policy) |> dict.to_pairs
  spends_seed && cap > 0 && minted == [Pair(token_name, cap)]
}

fn seed() -> OutputReference {
  OutputReference { transaction_id: #"01", output_index: 0 }
}

fn spending(output_reference: OutputReference) -> List<Input> {
  [
    Input {
      output_reference,
      output: Output {
        address: address.from_verification_key(#"aa"),
        value: assets.from_lovelace(2_000_000),
        datum: NoDatum,
        reference_script: None,
      },
    },
  ]
}

fn minting(name: ByteArray, quantity: Int) {
  assets.from_asset(#"cc", name, quantity)
}

test mints_the_cap_when_the_seed_is_spent() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: spending(seed()),
      mint: minting(token_name, 1_000),
    }
  mints_cap_once(tx, #"cc", seed(), 1_000)
}

test no_mint_without_the_seed() {
  let other = OutputReference { transaction_id: #"01", output_index: 1 }
  let tx =
    Transaction {
      ..placeholder,
      inputs: spending(other),
      mint: minting(token_name, 1_000),
    }
  !mints_cap_once(tx, #"cc", seed(), 1_000)
}

test no_mint_of_more_than_the_cap() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: spending(seed()),
      mint: minting(token_name, 1_001),
    }
  !mints_cap_once(tx, #"cc", seed(), 1_000)
}

test no_mint_of_less_than_the_cap() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: spending(seed()),
      mint: minting(token_name, 999),
    }
  !mints_cap_once(tx, #"cc", seed(), 1_000)
}

test no_burn() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: spending(seed()),
      mint: minting(token_name, -1_000),
    }
  !mints_cap_once(tx, #"cc", seed(), 1_000)
}

test no_other_name_under_the_policy() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: spending(seed()),
      mint: minting(#"6f74686572", 1_000),
    }
  !mints_cap_once(tx, #"cc", seed(), 1_000)
}

test no_second_name_next_to_the_token() {
  let tx =
    Transaction {
      ..placeholder,
      inputs: spending(seed()),
      mint: minting(token_name, 1_000) |> assets.add(#"cc", #"6f74686572", 1),
    }
  !mints_cap_once(tx, #"cc", seed(), 1_000)
}

test a_zero_cap_mints_nothing() {
  let tx = Transaction { ..placeholder, inputs: spending(seed()) }
  !mints_cap_once(tx, #"cc", seed(), 0)
}
