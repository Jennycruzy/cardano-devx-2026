use cardano/assets.{PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use standing_answer/protection_rules
use standing_answer/protection_types.{ProtectionAction, ProtectionDatum}

/// Funds locked against the result of a question: paid to one party when the
/// question settles with the result named in the datum, and to the funder on
/// any other result, on void, and after a deadline when it never settles.
///
/// Parameters:
/// - `answer_policy`: the answer script (and token policy) the question is from.
validator protection(answer_policy: PolicyId) {
  spend(
    datum: Option<Data>,
    redeemer: ProtectionAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(raw) = datum
    expect vault: ProtectionDatum = raw
    protection_rules.validate_spend(
      answer_policy,
      vault,
      redeemer,
      own_ref,
      self,
    )
  }

  else(_) {
    fail
  }
}
