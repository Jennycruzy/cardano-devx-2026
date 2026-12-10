use cardano/address.{Address}
use cardano/assets.{PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use standing_answer/bet_rules.{Setup}
use standing_answer/bet_types.{BetAction, BetDatum}

/// A two-party wager on the result of a question.
///
/// Parameters:
/// - `answer_policy`: the answer script (and token policy) the questions are from;
/// - `fee_bps`: the share of the pot kept as a fee, in basis points;
/// - `fee_address`: where the fee goes.
validator bet(answer_policy: PolicyId, fee_bps: Int, fee_address: Address) {
  spend(
    datum: Option<Data>,
    redeemer: BetAction,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(raw) = datum
    expect bet: BetDatum = raw
    bet_rules.validate_spend(
      Setup { answer_policy, fee_bps, fee_address },
      bet,
      redeemer,
      own_ref,
      self,
    )
  }

  else(_) {
    fail
  }
}
