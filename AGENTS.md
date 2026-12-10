# Contributor notes

standing-answer is a bonded-answer protocol on Cardano: a question is asked,
answered under a bond, and, if challenged, settled by a DAO court. Bets and
other contracts read the settled result.

## Layout

```
Justfile        top-level tasks (build, test, clean)
on-chain/       Aiken validators and their tests (writes the blueprint)
off-chain/      TypeScript transaction builders on MeshJS, deploy code, tests
devnet/         Yaci DevKit scripts for a local chain
blueprint/      plutus.json, written by the on-chain build
spec/           protocol documents (answer, bet, authority)
.env            shared connection settings (INDEXER_URL, CARDANO_NETWORK, ...)
```

The blueprint is the only link from on-chain to off-chain. The off-chain
build bundles `blueprint/plutus.json` into `off-chain/src/blueprint.generated.ts`
(generated, not committed). Read script bytes and parameter shapes from the
blueprint, never from the Aiken source.

## Commands

```bash
just build              # on-chain, then off-chain
just build-on-chain     # aiken build, copies plutus.json into blueprint/
just test-on-chain      # aiken check (must report 0 errors, 0 warnings)
just test-off-chain     # typecheck and the simulated-chain tests
just test-integration   # the same scenarios on a Yaci devnet (needs yaci-devkit)
just test               # all of the above
```

Run `just -f <dir>/Justfile --list` for a component's own tasks. Locally the
devnet tests need Yaci DevKit (`npm install -g @bloxbean/yaci-devkit`); CI runs
them.

## Conventions

- Validator logic lives in `on-chain/lib/standing_answer/` as pure functions
  with their own tests; `on-chain/validators/` only wires them to the
  transaction. Any change to a validator changes its script hash, so check the
  hashes in the blueprint before and after, and update `spec/` in the same
  change.
- Every on-chain rule has a test that fails when the rule is removed. Name
  tests after the attack in plain words (`fake_question_utxo_fails`).
- Off-chain builders return the built, unsigned transaction. Scenarios in
  `off-chain/test/scenarios.ts` run on the simulated chain (`test/sim.ts`) and
  on a devnet from the same code.
- Never commit mnemonics or keys. `off-chain/.env` is ignored; use
  `off-chain/.env.example` as the template.
- Commit messages are short and plain: `fix(court): ...`, `test(bet): ...`.
  Keep commits small and each one green.
