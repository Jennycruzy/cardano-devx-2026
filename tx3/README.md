# Tx3 templates

Transaction templates for the protocol's actions, written in
[Tx3](https://tx3.land), the transaction language of the Cardano developer
toolchain. `main.tx3` holds the datum and redeemer types (the same shapes as
`on-chain/lib/standing_answer/types.ak`, `bet_types.ak` and
`protection_types.ak`, and the court library's stake and proposal types) and
one template per action.

| Group | Templates |
|---|---|
| Question | `ask`, `cancel_ask`, `answer`, `finalise_unchallenged` |
| Court | `dispute`, `finalise_by_court_yes`, `finalise_by_court_no`, `finalise_by_court_void`, `expire_rejected_draft`, `expire_poll_without_winner`, `expire_orphan` |
| Bet | `offer_bet`, `take_bet`, `cancel_bet`, `settle_bet`, `settle_bet_void`, `timeout_bet` |
| Price protection | `protection_lock`, `protection_claim`, `protection_return`, `protection_expire` |

The script hashes and reference-script outputs are the ones recorded in
`deployments/preprod.json`, so a template resolves to the deployed scripts on
preprod. The bet and protection scripts are deployed by hash only, so a
transaction that spends them needs the script attached by the builder.

## Check

```
just check-tx3     # from the repository root
just -f tx3/Justfile check
just -f tx3/Justfile build   # compiles to .tx3/, which is not committed
```

This needs the Tx3 toolchain (`trix` and `tx3c`, installed by `tx3up`). The
templates are type-checked and compiled; they are not run against a node. The
tested transaction builders are the ones in `off-chain/`.

## What a template cannot say

- **Withdraw-zero authority.** A `cardano::withdrawal` block carries one fixed
  credential. A requester, maker or beneficiary that is a script, and the
  authority script of one question (its hash depends on the question), cannot be
  named in a template. Templates use the key signature (`signers`) instead.
  `cancel_ask` and `cancel_bet` are the two actions where the protocol also
  accepts a zero withdrawal.
- **Reading a case of a variant.** A template cannot read the fields of the
  `Answered` or `Disputed` state, so the caller passes the answer, its time,
  the evidence link and the verdict as parameters (`dispute`,
  `finalise_unchallenged`, `finalise_by_court_*`, `expire_*`). The on-chain
  script still checks each of them against the input datum.
- **Time in milliseconds.** A validity range is given in slots. A template turns
  slots into POSIX time with `slot_to_time`; the caller picks slots that match
  the bounds the rules need (for example, a lower bound at or after the answer
  time plus the window).
- **Optional payouts.** A fee of zero means the fee output must not exist.
  `finalise_unchallenged`, `finalise_by_court_*` and `settle_bet` always
  include it, so use them with a fee of at least 1.2 ada, or drop the output.
- **Lists that grow.** The stake position's lock list is passed whole in
  `dispute`: a template has no way to prepend to an input's list.
- **Tag datum.** A payout is tagged with a question token name (as bytes) or
  with the bet or vault's own output reference. The reference form
  (`datum: bet_utxo`) relies on the toolchain encoding a transaction reference
  the way the scripts expect; that is not checked here, only by a run on a node.
- **Output index.** `out_idx` in the poll mint redeemer is the index of the
  named output `poll`, which the template fills in.
