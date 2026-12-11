//// Types of the price-protection script: funds locked against the result of
//// a question.

use cardano/address.{Address}
use standing_answer/types.{Verdict}

/// One protection vault. Whoever locks it fixes who is paid for each result.
pub type ProtectionDatum {
  /// The question the vault depends on.
  question_nft: ByteArray,
  /// Takes the funds back on any other result, and after the deadline when
  /// the question never settles.
  funder: Address,
  /// Is paid when the question settles with `pays_on`.
  beneficiary: Address,
  /// The result that pays the beneficiary: `Yes` or `No`, never `Void`.
  pays_on: Verdict,
  /// POSIX milliseconds. From then on, and once the question can no longer be
  /// answered or judged, a question that has no settled record refunds the funder.
  deadline: Int,
}

pub type ProtectionAction {
  /// Pay the vault out from the settled question: the beneficiary on
  /// `pays_on`, the funder on the other result and on void.
  Settle
  /// Refund the funder when the question never settled.
  Expire
}
