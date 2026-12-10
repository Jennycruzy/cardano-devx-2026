//// The effect scripts of a court. One script stands for one verdict. It runs
//// as a withdraw-0 script and approves only when this very transaction closes
//// a poll in its favour and settles the disputed question that owns that poll.
////
//// The proposal script only forces the winner's script to run. It cannot tell
//// which poll closed, and any later poll that lists the same script could run
//// it again. So the script ties the poll to the question here: the poll is
//// burned, the question holds that poll's id, and the question moves to its
//// final state with this script's verdict.

use aiken/collection/dict
use aiken/collection/list
use aiken/crypto.{ScriptHash}
use cardano/address.{Script}
use cardano/assets.{PolicyId, has_any_nft, quantity_of, tokens}
use cardano/transaction.{InlineDatum, Transaction}
use contracts_library/dao/proposal/effect.{am_i_the_winner}
use contracts_library/dao/utils.{get_unique_token_name, spend_redeemer}
use standing_answer/types.{
  Action, AnswerDatum, Court, Disputed, Final, FinaliseByCourt, Verdict,
}

/// Does this transaction settle exactly one disputed question with `outcome`,
/// by the poll that just ended in favour of `own_hash`?
pub fn settles(
  proposal_policy: PolicyId,
  answer_hash: ScriptHash,
  outcome: Verdict,
  own_hash: ScriptHash,
  tx: Transaction,
) -> Bool {
  if !am_i_the_winner(proposal_policy, own_hash, tx) {
    False
  } else {
    // exactly one poll input, as `am_i_the_winner` has just established
    expect [poll] = list.filter(
      tx.inputs,
      fn(i) {
        i.output.address.payment_credential == Script(proposal_policy) && has_any_nft(
          i.output.value,
          proposal_policy,
        )
      },
    )
    let poll_id = get_unique_token_name(poll.output.value, proposal_policy)
    // exactly one question input, holding exactly one question token
    expect [question] = list.filter(
      tx.inputs,
      fn(i) { i.output.address.payment_credential == Script(answer_hash) },
    )
    expect [Pair(name, 1)] = question.output.value
      |> tokens(answer_hash)
      |> dict.to_pairs()
    expect InlineDatum(raw) = question.output.datum
    expect datum: AnswerDatum = raw
    expect Disputed { proposal_id, .. } = datum.state
    expect action: Action = spend_redeemer(tx, question.output_reference)
    // the question's continuation, found by its token
    expect Some(out) = list.find(
      tx.outputs,
      fn(o) { quantity_of(o.value, answer_hash, name) == 1 },
    )
    expect out.address == question.output.address
    expect InlineDatum(raw_out) = out.datum
    expect next: AnswerDatum = raw_out
    expect Final { answer, how, .. } = next.state
    and {
      quantity_of(tx.mint, proposal_policy, poll_id) == -1,
      proposal_id == poll_id,
      action == FinaliseByCourt,
      answer == outcome,
      how == Court,
    }
  }
}
