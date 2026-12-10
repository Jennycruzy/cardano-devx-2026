use cardano/address.{Credential}
use cardano/certificate.{Certificate}
use cardano/transaction.{OutputReference, Transaction}
use contracts_library/withdraw_zero.{accept_registration}
use standing_answer/gate

/// The only authority of the court's settings: it approves one transaction,
/// the one that spends `seed`. Its stake credential is registered once so it
/// can be named as an authority.
validator launch_gate(seed: OutputReference) {
  withdraw(_redeemer: Data, _account: Credential, self: Transaction) {
    gate.spends(self, seed)
  }

  publish(_redeemer: Data, certificate: Certificate, _self: Transaction) {
    accept_registration(certificate)
  }

  else(_) {
    fail
  }
}
