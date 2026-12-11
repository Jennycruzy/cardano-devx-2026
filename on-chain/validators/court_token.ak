use cardano/assets.{PolicyId}
use cardano/transaction.{OutputReference, Transaction}
use standing_answer/capped_token

/// The court token of a test deployment: `cap` of it, minted once, in the
/// transaction that spends `seed`.
validator court_token(seed: OutputReference, cap: Int) {
  mint(_redeemer: Data, policy_id: PolicyId, self: Transaction) {
    capped_token.mints_cap_once(self, policy_id, seed, cap)
  }

  else(_) {
    fail
  }
}
