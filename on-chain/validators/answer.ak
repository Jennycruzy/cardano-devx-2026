use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use standing_answer/rules
use standing_answer/types.{Action, Ask, Burn, MintAction}

/// A question that anyone can answer and anyone can challenge.
///
/// Parameters:
/// - `settings_policy` / `settings_token`: the Settings NFT that holds the
///   default terms; read only when a question is asked.
/// - `proposal_policy`: the court's proposal script hash, fixed at compile time.
validator answer(
  settings_policy: PolicyId,
  settings_token: AssetName,
  proposal_policy: PolicyId,
) {
  mint(redeemer: MintAction, policy_id: PolicyId, self: Transaction) {
    when redeemer is {
      Ask { seed_ref } ->
        rules.validate_ask(
          self,
          policy_id,
          seed_ref,
          settings_policy,
          settings_token,
        )
      Burn -> rules.validate_burn(self, policy_id)
    }
  }

  spend(
    datum: Option<Data>,
    redeemer: Action,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(_) = datum
    rules.validate_spend(redeemer, self, own_ref, proposal_policy)
  }

  else(_) {
    fail
  }
}
