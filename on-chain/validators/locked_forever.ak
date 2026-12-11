use aiken/fuzz
use cardano/transaction.{OutputReference, Transaction, placeholder}

/// A script with no spending path. Whatever is sent to its address can never
/// be spent: every spend fails, whatever the datum, redeemer or transaction,
/// and it has no other purpose either. Used to put test court tokens out of
/// reach for good.
validator locked_forever {
  spend(
    _datum: Option<Data>,
    _redeemer: Data,
    _own_ref: OutputReference,
    _self: Transaction,
  ) {
    False
  }

  else(_) {
    fail
  }
}

fn some_ref() -> OutputReference {
  OutputReference { transaction_id: #"01", output_index: 0 }
}

test nothing_can_be_spent_with_no_datum() {
  !locked_forever.spend(None, 0, some_ref(), placeholder)
}

test nothing_can_be_spent_with_a_datum() {
  let datum: Data = 42
  !locked_forever.spend(Some(datum), 0, some_ref(), placeholder)
}

test nothing_can_be_spent_with_any_redeemer(redeemer via fuzz.int()) {
  let r: Data = redeemer
  !locked_forever.spend(None, r, some_ref(), placeholder)
}

test nothing_can_be_spent_with_any_datum_and_redeemer(
  pair via fuzz.both(fuzz.int(), fuzz.int()),
) {
  let (a, b) = pair
  let datum: Data = a
  let redeemer: Data = b
  !locked_forever.spend(Some(datum), redeemer, some_ref(), placeholder)
}
