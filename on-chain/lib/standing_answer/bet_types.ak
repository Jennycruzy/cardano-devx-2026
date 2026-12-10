//// Types of the bet script: a two-party wager on the result of a question.

use cardano/address.{Address}
use cardano/assets.{Lovelace}
use standing_answer/types.{Verdict}

pub type BetDatum {
  /// A standing offer: the maker has locked `stake` and takes `side`.
  Offer {
    question_nft: ByteArray,
    side: Verdict,
    maker: Address,
    stake: Lovelace,
    /// POSIX milliseconds. The offer can be taken until then.
    taker_by: Int,
  }
  /// A matched bet: both stakes are locked.
  Matched {
    question_nft: ByteArray,
    maker_side: Verdict,
    maker: Address,
    taker: Address,
    stake: Lovelace,
    /// POSIX milliseconds. After this the bet can be refunded if the question
    /// has no settled record.
    settle_by: Int,
  }
}

pub type BetAction {
  /// Match an offer. `taker` is where the taker's payout goes.
  Take { taker: Address }
  /// Pay out a matched bet from the settled question.
  Settle
  /// The maker takes an unmatched offer back.
  Cancel
  /// Refund both sides of a matched bet whose question never settled.
  Timeout
}
