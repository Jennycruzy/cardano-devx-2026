use cardano/assets.{AssetName, PolicyId}
use cardano/transaction.{Transaction}
use contracts_library/settings/utils.{get_settings_datum}
use standing_answer/types.{AnswerSettings, Terms}

/// The terms stored in the Settings UTxO, read from the reference input that
/// holds the Settings NFT. `settings_policy` and `settings_token_name` must be
/// validator parameters.
pub fn read_terms(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Terms {
  let datum = get_settings_datum(tx, settings_policy, settings_token_name)
  expect settings: AnswerSettings = datum.current
  settings.terms
}
