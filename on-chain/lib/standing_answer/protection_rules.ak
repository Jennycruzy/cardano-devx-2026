//// Rules of the price-protection script. Someone locks funds and names a
//// question. When the question settles with the result the vault is waiting
//// for, the beneficiary is paid; with any other result, or void, the funder
//// is paid. If the question never settles, the funder is refunded after a
//// deadline.
////
//// Rules that hold for every spend:
//// - exactly one input of the transaction sits at the script;
//// - the payout carries the vault's own output reference as inline datum, so
////   one output can never pay two vaults;
//// - the payout holds everything the vault held;
//// - the question is only ever read from a reference input that holds its
////   token at the answer script's address.

use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{Address, Script}
use cardano/assets.{Assets, PolicyId, match}
use cardano/transaction.{
  InlineDatum, Output, OutputReference, Transaction, find_input,
}
use standing_answer/protection_types.{
  Expire, ProtectionAction, ProtectionDatum, Settle,
}
use standing_answer/read
use standing_answer/rules.{address_ok}
use standing_answer/types.{Void}

/// What the outputs tagged with `tag` pay to `address`, added up.
pub fn paid_value(outputs: List<Output>, address: Address, tag: Data) -> Assets {
  list.foldl(
    outputs,
    assets.zero,
    fn(o, total) {
      if o.address == address && o.datum == InlineDatum(tag) {
        assets.merge(total, o.value)
      } else {
        total
      }
    },
  )
}

/// Is everything the vault held paid to `address`, tagged with `tag`?
pub fn pays_all(
  outputs: List<Output>,
  address: Address,
  held: Assets,
  tag: Data,
) -> Bool {
  address_ok(address) && match(paid_value(outputs, address, tag), held, >=)
}

/// Extra time after the question's last court moment before a refund is
/// allowed, so a verdict counted at the very end can still be recorded first
/// (one day).
pub const margin = 86_400_000

pub fn validate_spend(
  answer_policy: PolicyId,
  datum: ProtectionDatum,
  action: ProtectionAction,
  own_ref: OutputReference,
  tx: Transaction,
) -> Bool {
  expect Some(own) = find_input(tx.inputs, own_ref)
  expect Script(hash) = own.output.address.payment_credential
  let one_input = 1 == list.count(
    tx.inputs,
    fn(i) { i.output.address.payment_credential == Script(hash) },
  )
  let tag: Data = own_ref
  one_input && when action is {
    Settle ->
      when
        read.read_final(answer_policy, datum.question_nft, tx.reference_inputs)
      is {
        Some(verdict) -> {
          // a vault that waits for void could pay the funder's counterparty on
          // a question nobody could answer
          let payable = datum.pays_on != Void
          let due = if payable && verdict == datum.pays_on {
            datum.beneficiary
          } else {
            datum.funder
          }
          pays_all(tx.outputs, due, own.output.value, tag)
        }
        None -> False
      }
    Expire ->
      when tx.validity_range.lower_bound.bound_type is {
        Finite(lower) ->
          when
            read.read_question(
              answer_policy,
              datum.question_nft,
              tx.reference_inputs,
            )
          is {
            Some(question) -> {
              // the question can no longer be answered, challenged or judged,
              // and the court's verdict has had time to be recorded: the
              // question itself only expires after two court lengths
              let over = question.question.answer_by + question.terms.answer_window + 2 * question.terms.max_court + margin
              and {
                lower >= datum.deadline,
                lower > over,
                read.is_open_or_disputed(
                  answer_policy,
                  datum.question_nft,
                  tx.reference_inputs,
                ),
                pays_all(tx.outputs, datum.funder, own.output.value, tag),
              }
            }
            None -> False
          }
        _ -> False
      }
  }
}
