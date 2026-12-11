//// Shared types for the bonded-answer protocol.

use aiken/crypto.{ScriptHash}
use cardano/address.{Address}
use cardano/assets.{Lovelace}
use cardano/transaction.{OutputReference}

/// A binary result. `Void` means the question had no clear answer.
pub type Verdict {
  Yes
  No
  Void
}

/// The rules a question lives under. Copied from the Settings UTxO when the
/// question is asked and never read again, so a later change to Settings can
/// not affect a question that already exists.
pub type Terms {
  /// Milliseconds after an answer during which it can be challenged.
  answer_window: Int,
  /// The exact bond, in lovelace, put up by an answerer and by a challenger.
  bond: Lovelace,
  /// Fee on the reward, in basis points.
  fee_bps: Int,
  fee_address: Address,
  /// The three scripts that settle a question for Yes, No and Void.
  effect_yes: ScriptHash,
  effect_no: ScriptHash,
  effect_void: ScriptHash,
  /// Longest allowed court (draft + voting + tally), in milliseconds.
  max_court: Int,
  /// Where bonds go when a court reaches no result.
  sink_address: Address,
  /// Largest bet on one question, as basis points of the bond.
  max_bet_per_bond_bps: Int,
  /// Lovelace kept with the question record on top of the reward.
  record_ada: Lovelace,
}

/// The value stored in the Settings UTxO (`current`). A single-field record,
/// which is the shape the library's typed Settings validator expects.
pub type AnswerSettings {
  terms: Terms,
}

/// What is asked. Never changes after the question is created.
pub type Question {
  text: ByteArray,
  source: ByteArray,
  /// POSIX milliseconds. Nobody can answer before this time.
  event_time: Int,
  void_rule: ByteArray,
  requester: Address,
  reward: Lovelace,
  /// POSIX milliseconds. The last moment an answer can be given.
  answer_by: Int,
  /// POSIX milliseconds, at or before the event time. The requester can take
  /// the question back only before this time, and bets can be taken only at
  /// or after it, so a bet never rests on a question that can still vanish.
  cancel_by: Int,
}

pub type Resolution {
  Unchallenged
  Court
  Expired
  /// The requester took an unanswered question back. Recorded as void, so
  /// anything that relies on the question settles at once.
  Cancelled
}

pub type State {
  Open
  Answered {
    answer: Verdict,
    answerer: Address,
    /// The upper bound of the answering transaction's validity range.
    at: Int,
    evidence_url: ByteArray,
  }
  Disputed {
    answer: Verdict,
    answerer: Address,
    disputer: Address,
    at: Int,
    evidence_url: ByteArray,
    proposal_id: ByteArray,
  }
  Final { answer: Verdict, evidence_url: ByteArray, how: Resolution }
}

/// The datum of the question UTxO.
pub type AnswerDatum {
  question: Question,
  terms: Terms,
  state: State,
}

/// Redeemer of the minting side.
pub type MintAction {
  /// Create a question. The token is named after `seed_ref`, which must be
  /// spent in the same transaction.
  Ask { seed_ref: OutputReference }
  /// Refused: a question's token is never burned.
  Burn
}

/// Redeemer of the spending side.
pub type Action {
  CancelAsk
  Answer { answer: Verdict, answerer: Address, evidence_url: ByteArray }
  Dispute
  FinaliseUnchallenged
  FinaliseByCourt
  Expire
}
