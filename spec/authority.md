# Authority adapter and `read_final`

## Purpose

Any contract can read the result of a question without trusting a key. There
are two ways: call `read_final` from Aiken, or use the authority script as a
credential a market already knows how to check.

## `read_final(answer_policy, question_nft, reference_inputs) -> Option<Verdict>`

Lives in `on-chain/lib/standing_answer/read.ak`.

- It looks at the reference inputs only. A consumer never spends the question.
- A reference input counts only if it holds exactly one token named
  `question_nft` under `answer_policy` and sits at the script address whose
  payment credential is `Script(answer_policy)`. The answer script is both the
  token policy and the spending script, and the token never leaves that
  address, so a copied datum without the token proves nothing.
- It returns `Some(verdict)` only when the datum state is `Final`. Open, Answered and Disputed give `None`.
  A question its requester cancelled is a `Final` record with the verdict
  `Void` (how: cancelled), so it reads as `Some(Void)`.
- If more than one reference input holds the token, or the datum is not
  inline, it returns `None`.
- Related helpers: `read_question` (the datum in any state), `has_final`
  (is any reference a settled record of this question), `settled_with`.

### Consumer example

```aiken
use standing_answer/read
use standing_answer/types.{Yes}

validator my_market(answer_policy: PolicyId, question_nft: ByteArray) {
  spend(datum: Option<Data>, _r: Data, _ref: OutputReference, self: Transaction) {
    expect Some(_) = datum
    // pay out the "yes" side only when the question is settled with Yes
    when read.read_final(answer_policy, question_nft, self.reference_inputs) is {
      Some(Yes) -> pays_yes_holders(self)
      _ -> False
    }
  }
}
```

The answer script hash is a compile-time parameter. Never take the policy
from the datum or the redeemer.

## Authority script `authority(answer_policy, question_nft, outcome)`

A withdraw-0 script with a `publish` handler.

- Withdraw passes if and only if
  `read_final(answer_policy, question_nft, reference_inputs) == Some(outcome)`.
- Publish uses the library's `accept_registration`: it can be registered,
  never deregistered.
- One instance per outcome gives three credentials per question. Their hashes
  differ, since `outcome` is a parameter.

### Using it from a market

A market that asks for a resolver credential per outcome (an "authority"
credential) is given `Script(authority_hash)` for that outcome. To resolve,
the transaction:

1. registers the credential once (a stake registration certificate; the
   script's `publish` handler runs);
2. adds the question UTxO as a reference input;
3. withdraws zero from the credential.

The off-chain package has `authorityScripts`, `registerAuthority` and
`vouch` for these steps.

## Threats

| Attack | Stop |
|---|---|
| Fake question UTxO with a copied datum | Token under the pinned policy at the answer address is required |
| Same datum at another script address | Address check |
| Question not yet settled | State must be `Final` |
| Wrong outcome | The instance holds one outcome; any other result fails |
| Two inputs claim the token | `None` |
| Answer script spent instead of referenced | Only reference inputs are read |
| Wrong policy parameter | A different policy finds nothing |

Tests: `on-chain/lib/standing_answer/read.test.ak`,
`on-chain/validators/authority.ak` (tests at the bottom), and the devnet
scenario that withdraws with each outcome.
