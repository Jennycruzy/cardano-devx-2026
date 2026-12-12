//// A bet and a protection vault in one transaction: each pays its own tagged
//// output, so one output can never serve both.

use cardano/address.{Address}
use cardano/assets.{from_lovelace}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, placeholder,
}
use standing_answer/bet_mock
use standing_answer/bet_rules
use standing_answer/bet_types
use standing_answer/mock
use standing_answer/protection_rules
use standing_answer/protection_types.{ProtectionDatum, Settle as VaultSettle}
use standing_answer/types.{Yes}

const vault_hash = #"cdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcdcd"

const locked = 40_000_000

fn vault_ref() -> OutputReference {
  mock.ref(21)
}

fn vault(deadline: Int) -> ProtectionDatum {
  ProtectionDatum {
    question_nft: mock.name(),
    funder: mock.requester(),
    beneficiary: mock.other_person(),
    pays_on: Yes,
    deadline,
  }
}

fn vault_input(d: ProtectionDatum) -> Input {
  Input {
    output_reference: vault_ref(),
    output: Output {
      address: address.from_script(vault_hash),
      value: from_lovelace(locked),
      datum: InlineDatum(d),
      reference_script: None,
    },
  }
}

fn tagged(to: Address, lovelace: Int, tag: Data) -> Output {
  Output {
    address: to,
    value: from_lovelace(lovelace),
    datum: InlineDatum(tag),
    reference_script: None,
  }
}

// A bet and a protection vault settled in one transaction:
// each tags its payouts with its own output reference, so one output can not
// serve both.

fn bet_and_vault_tx(outputs: List<Output>) -> Transaction {
  let final_yes = bet_mock.question_ref(bet_mock.question_final(Yes))
  Transaction {
    ..placeholder,
    inputs: [
      bet_mock.bet_input(bet_mock.matched(), 2 * bet_mock.stake),
      vault_input(vault(2_000_000_000)),
    ],
    reference_inputs: [final_yes],
    outputs,
  }
}

test a_bet_and_a_vault_each_need_their_own_payout() {
  // the maker took Yes in the mock and the vault pays the beneficiary on Yes;
  // make the bet winner and the vault beneficiary the same address
  let winner = bet_mock.maker()
  let pot = 2 * bet_mock.stake
  let fee = bet_rules.fee_of(pot, bet_mock.fee_bps)
  let bet_tag: Data = bet_mock.bet_ref()
  let shared_vault =
    ProtectionDatum { ..vault(2_000_000_000), beneficiary: winner }
  let tx =
    Transaction {
      ..bet_and_vault_tx([]),
      inputs: [
        bet_mock.bet_input(bet_mock.matched(), pot),
        vault_input(shared_vault),
      ],
      // one big output tagged for the bet only
      outputs: [
        tagged(winner, pot + locked, bet_tag),
        tagged(bet_mock.setup().fee_address, fee, bet_tag),
      ],
    }
  !protection_rules.validate_spend(
    mock.policy,
    shared_vault,
    VaultSettle,
    vault_ref(),
    tx,
  )
}

test a_bet_and_a_vault_both_settle_with_their_own_payouts() {
  let winner = bet_mock.maker()
  let pot = 2 * bet_mock.stake
  let fee = bet_rules.fee_of(pot, bet_mock.fee_bps)
  let bet_tag: Data = bet_mock.bet_ref()
  let vault_tag: Data = vault_ref()
  let shared_vault =
    ProtectionDatum { ..vault(2_000_000_000), beneficiary: winner }
  let tx =
    Transaction {
      ..bet_and_vault_tx([]),
      inputs: [
        bet_mock.bet_input(bet_mock.matched(), pot),
        vault_input(shared_vault),
      ],
      outputs: [
        tagged(winner, pot - fee, bet_tag),
        tagged(bet_mock.setup().fee_address, fee, bet_tag),
        tagged(winner, locked, vault_tag),
      ],
    }
  protection_rules.validate_spend(
    mock.policy,
    shared_vault,
    VaultSettle,
    vault_ref(),
    tx,
  ) && bet_rules.validate_spend(
    bet_mock.setup(),
    bet_mock.matched(),
    bet_types.Settle,
    bet_mock.bet_ref(),
    tx,
  ) && !bet_rules.validate_spend(
    bet_mock.setup(),
    bet_mock.matched(),
    bet_types.Settle,
    bet_mock.bet_ref(),
    Transaction {
      ..tx,
      outputs: [
        tagged(winner, pot - fee, vault_tag),
        tagged(bet_mock.setup().fee_address, fee, bet_tag),
        tagged(winner, locked, vault_tag),
      ],
    },
  )
}
