//// Reading the result of a question from another script.
////
//// A consumer (a market, a bet, any validator) adds the question's UTxO as a
//// reference input and asks `read_final` for the verdict. The answer is only
//// trusted when the UTxO holds the question token under the answer script's
//// own policy and sits at that script's address: the token can only be minted
//// by the answer script and never leaves its address, so a copied datum
//// without the token proves nothing.

use aiken/collection/list
use cardano/address.{Script}
use cardano/assets.{PolicyId, quantity_of}
use cardano/transaction.{InlineDatum, Input, NoDatum}
use standing_answer/types.{AnswerDatum, Disputed, Final, Open, Verdict}

/// The reference inputs that hold the token `question_nft` of `answer_policy`
/// at the answer script's address.
pub fn candidates(
  answer_policy: PolicyId,
  question_nft: ByteArray,
  reference_inputs: List<Input>,
) -> List<Input> {
  list.filter(
    reference_inputs,
    fn(i) {
      i.output.address.payment_credential == Script(answer_policy) && quantity_of(
        i.output.value,
        answer_policy,
        question_nft,
      ) == 1
    },
  )
}

/// The datum of the one reference input that holds the question, or `None` if
/// there is no such input, more than one, or its datum is not inline.
pub fn read_question(
  answer_policy: PolicyId,
  question_nft: ByteArray,
  reference_inputs: List<Input>,
) -> Option<AnswerDatum> {
  when candidates(answer_policy, question_nft, reference_inputs) is {
    [only] ->
      when only.output.datum is {
        InlineDatum(raw) -> {
          expect datum: AnswerDatum = raw
          Some(datum)
        }
        NoDatum -> None
        _ -> None
      }
    _ -> None
  }
}

/// The verdict of a settled question, or `None` while it is not settled.
pub fn read_final(
  answer_policy: PolicyId,
  question_nft: ByteArray,
  reference_inputs: List<Input>,
) -> Option<Verdict> {
  when read_question(answer_policy, question_nft, reference_inputs) is {
    Some(datum) ->
      when datum.state is {
        Final { answer, .. } -> Some(answer)
        _ -> None
      }
    None -> None
  }
}

/// Is any reference input a settled record of this question? Used to refuse
/// a timeout when the answer is available.
pub fn has_final(
  answer_policy: PolicyId,
  question_nft: ByteArray,
  reference_inputs: List<Input>,
) -> Bool {
  list.any(
    candidates(answer_policy, question_nft, reference_inputs),
    fn(i) {
      when i.output.datum is {
        InlineDatum(raw) -> {
          expect datum: AnswerDatum = raw
          when datum.state is {
            Final { .. } -> True
            _ -> False
          }
        }
        _ -> False
      }
    },
  )
}

/// Is the question shown, and still unsettled and unanswered or in the court
/// (open or disputed)? A timeout needs this: an answered question must be
/// finalised, and a settled one settles its bets, so neither lets a bet be
/// refunded.
pub fn is_open_or_disputed(
  answer_policy: PolicyId,
  question_nft: ByteArray,
  reference_inputs: List<Input>,
) -> Bool {
  when read_question(answer_policy, question_nft, reference_inputs) is {
    Some(datum) ->
      when datum.state is {
        Open -> True
        Disputed { .. } -> True
        _ -> False
      }
    None -> False
  }
}

/// Is the question settled with exactly `outcome`, according to the reference
/// inputs? This is the whole rule of the authority script.
pub fn settled_with(
  answer_policy: PolicyId,
  question_nft: ByteArray,
  outcome: Verdict,
  reference_inputs: List<Input>,
) -> Bool {
  read_final(answer_policy, question_nft, reference_inputs) == Some(outcome)
}
