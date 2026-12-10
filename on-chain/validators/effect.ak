use aiken/crypto.{ScriptHash}
use cardano/address.{Credential, Script}
use cardano/assets.{PolicyId}
use cardano/certificate.{Certificate}
use cardano/transaction.{Transaction}
use contracts_library/withdraw_zero.{accept_registration}
use standing_answer/effect_rules
use standing_answer/types.{Verdict}

/// The court script for one verdict of a question. Run as a withdraw-0 script
/// by the proposal script when its poll ends in favour of this verdict.
///
/// Parameters:
/// - `proposal_policy`: the court's proposal script hash;
/// - `answer_hash`: the answer script this effect_rules.settles for;
/// - `outcome`: the verdict this instance stands for.
validator effect(
  proposal_policy: PolicyId,
  answer_hash: ScriptHash,
  outcome: Verdict,
) {
  withdraw(_redeemer: Data, account: Credential, self: Transaction) {
    expect Script(own_hash) = account
    effect_rules.settles(proposal_policy, answer_hash, outcome, own_hash, self)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}
