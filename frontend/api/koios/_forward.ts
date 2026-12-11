// A pass-through to the public Koios API. Browsers are not allowed to call
// Koios directly (it sends no CORS header), so the page calls this on its own
// site instead. Only the chain-reading and submit endpoints are forwarded.

export const KOIOS_BASE = "https://preprod.koios.rest/api/v1";

const ALLOWED = /^(tip|genesis|totals|epoch_params|epoch_info|address_info|address_utxos|address_txs|credential_utxos|credential_txs|asset_[a-z_]+|policy_asset_[a-z_]+|tx_info|tx_utxos|tx_status|submittx|ogmios|utxo_info|block_info|blocks|account_[a-z_]+|script_[a-z_]+|datum_info)$/;

/** The Koios path a request for `/api/koios/<path>?<query>` names, or null when it is not allowed. */
export function koiosTarget(url: string, base = KOIOS_BASE): string | null {
  const m = /^\/api\/koios\/([a-z_]+)(\?.*)?$/.exec(url);
  if (!m || !ALLOWED.test(m[1]!)) return null;
  return `${base}/${m[1]}${m[2] ?? ""}`;
}
