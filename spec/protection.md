# Price protection

## Purpose

Funds locked against the result of a question. One party is paid when the
question settles with the result the vault names, the funder takes the funds
back on any other result and on void, and a deadline refunds the funder when
the question never settles. The script reads the question through `read.ak`,
the same way the bet does, and never spends it.

## Actors

- **Funder**: locks the funds. Nothing is signed after that: every later
  transaction can be submitted by anyone, because the script only accepts
  payouts to the right party.
- **Beneficiary**: the protected party, paid when the question settles with
  the result named in the vault.

## Validator `protection(answer_policy)`

Datum:

| Field | Meaning |
|---|---|
| `question_nft` | The question the vault depends on |
| `funder` | Address that is refunded |
| `beneficiary` | Address that is paid on `pays_on` |
| `pays_on` | `Yes` or `No` |
| `deadline` | POSIX ms |

Redeemer: `Settle` or `Expire`.

Rules that hold for every spend:

- exactly one input of the transaction sits at the script (the reason is in
  "Why one script input per transaction" in `answer.md`);
- the payout carries the vault's own output reference as inline datum, so one
  output can never pay two vaults;
- the payout holds everything the vault held, to one address, and the address
  has no pointer stake part;
- the question is read from a reference input that holds its token at the
  answer script's address (`read.ak`), and the answer script hash is a
  parameter of the script, never taken from the datum or the redeemer.

`Settle`: the question is settled. The beneficiary is paid when the result is
`pays_on`. The funder is paid on any other result, including void. A vault
whose `pays_on` is `Void` never pays the beneficiary.

`Expire`: the transaction's lower bound is at or after `deadline` and after
the moment the question itself could expire plus a margin of one day
(`answer_by + answer_window + 2 * max_court + margin`). A verdict counted at the
very end of the longest court can therefore still be recorded before any
refund is possible. The question is shown open or in the court. An answered question must be
finalised, and a settled one pays by `Settle`, so neither refunds. The funder
is paid.

## Threats

| Attack | Stop |
|---|---|
| Fake question with a copied datum | The question token at the answer address is required |
| Two vaults paid by one output | One script input per transaction; payouts are tagged with the vault's own reference |
| Payout to another address, or too little | The due address and the vault's full value are required |
| Refund by hiding a settled record | The refund needs the question shown, and open or in court |
| Early deadline taking the funds back from a live question | The refund also waits until the question could itself expire, plus a day, so a court verdict counted at the last moment is recorded first |
| Question spent instead of referenced | Only reference inputs are read |

A vault whose `question_nft` names no question of this answer deployment can
never be settled or refunded, because the question must be shown. The SDK
checks this when locking; a raw lock does not.

Tests: `on-chain/lib/standing_answer/protection.test.ak`, and the simulated
chain scenarios in `off-chain/test/consumers.ts`.
