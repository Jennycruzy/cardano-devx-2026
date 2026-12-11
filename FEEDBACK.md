# Developer feedback

Notes from building this project on cardano-init, the ContractsLibrary (Aiken library and `@contracts-library/meshjs`), a Yaci DevKit devnet, Koios and MeshJS. Each note says what happened, where to see it in this repository, and what would have saved us time. These are things that cost us hours; none is a complaint about the design of the library, which we found sound.

Library version: ContractsLibrary v0.2.0. Mesh: pinned in [`off-chain/package.json`](off-chain/package.json). Aiken 1.1.24.

## ContractsLibrary

### 1. The DAO cannot stake ADA, so a test court needs its own token

What happened: the DAO's stake positions hold a native token, not ADA, so a court has nothing to vote with until someone mints one. We found no test token for this in the starter or the library. We wrote a one-time mint policy for it ([`on-chain/validators/court_token.ak`](on-chain/validators/court_token.ak), [`capped_token.ak`](on-chain/lib/standing_answer/capped_token.ak)) and a claim function ([`off-chain/src/court-token.ts`](off-chain/src/court-token.ts)).

Suggestion: ship a tiny capped test-token policy and a faucet-claim example in the library or in cardano-init's DAO template, clearly marked test-only.

### 2. A winning effect whose stake credential is not registered stops the poll for good

What happened: a poll's winning effect runs as a withdraw-zero credential. If that credential was never registered, the transaction that ends the poll cannot be built, and the poll cannot end. Deployment now registers the three effect credentials and then checks them ([`off-chain/src/deploy.ts:82-120`](off-chain/src/deploy.ts), registration at `deploy.ts:195-210`).

Suggestion: say it plainly in the DAO docs, next to the proposal effect description, and have the Mesh builder for creating a poll warn when a listed effect credential is not registered.

### 3. The poll output is fixed at 2 ADA, which is below the ledger minimum for a real datum

What happened: the library's builder puts 2 ADA on the poll output. With a six-decimal token and three effect hashes in the datum, the ledger minimum is higher, so the transaction is refused. We drop the library's figure from the output and let the builder work out the minimum, and refuse to build if the validator's cap is passed ([`off-chain/src/court.ts:123-160`](off-chain/src/court.ts), `withLedgerMinimum`). The patch looks for one output labelled `proposal`, so a library that renames the label makes our code fail loudly instead of silently.

Suggestion: size the poll output from its datum in the Mesh builder, as the other outputs are.

### 4. Anyone can close a poll with no winner, and nothing forces the question into that transaction

What happened: a stranger can end a poll (or reject a draft) that has no winner. The poll token is then burned, and a question that was waiting on it has no way to move. We added an expiry path to the answer validator that works with or without the poll ([`spec/answer.md`](spec/answer.md), tests `expire_*` in [`SECURITY.md`](SECURITY.md)). This is a design point for every consumer of the DAO, not only ours.

Suggestion: document it as a known property of poll effects ("a consumer must handle the poll ending without it"), and show the pattern.

### 5. The person who opens a poll cannot vote on it with the same position

What happened: opening a poll locks a stake position for the poll, so a challenger who wants to also vote needs a second position. The app locks two positions in one flow ([`frontend/src/app/actions.ts:109`](frontend/src/app/actions.ts)). 

Suggestion: one line in the DAO docs, and a Mesh helper that splits a stake into two positions.

### 6. Settings authority is full trust

What happened: whoever can propose and apply Settings changes can change what a court does. For the court we used a one-time gate validator that approves only the transaction that launches the settings, so after launch nobody can propose, apply or close ([`on-chain/validators/launch_gate.ak`](on-chain/validators/launch_gate.ak)). We then had to write a test that proves it ([`SECURITY.md`](SECURITY.md), `the_court_settings_can_not_be_changed`).

Suggestion: ship a "frozen settings" authority as an example, since many deployments will want it.

### 7. Negative tests can pass for the wrong reason

What happened: a test that expects a failure also passes when the transaction is malformed in some other way, so a test can pass without testing its guard. We rewrote the negative tests to start from a passing baseline and change one thing, and checked each by removing its guard (commits `3515f71`, `4995e72`). On the TypeScript side every expected failure must state its reason (`failsWith` in [`off-chain/test/scenarios.ts`](off-chain/test/scenarios.ts)).

Suggestion: a test helper that takes a passing transaction and a mutation, and fails if the baseline does not pass.

## cardano-init

### 8. Starter removal is manual

What happened: the scaffold carries a sample gift card contract, its helpers and its spec. Removing it meant touching the on-chain folder, the off-chain bindings, the tests and the docs ([`f74382c`](https://github.com/Jennycruzy/cardano-devx-2026/commit/f74382c)).

Suggestion: a `just remove-sample` task, or keep the sample in one folder that can be deleted whole.

### 9. The blueprint-to-off-chain bundle is the right seam

What happened: reading script bytes and parameter shapes from `blueprint/plutus.json` instead of the Aiken source worked well for us, and `off-chain/src/blueprint.generated.ts` kept both sides in step. [`AGENTS.md`](AGENTS.md) states the rule ("read script bytes and parameter shapes from the blueprint, never from the Aiken source").

Suggestion: keep this rule in the generated contributor notes.

### 10. `just test` needs the devnet, so a small machine cannot run it

What happened: on a 2 CPU, 1.9 GB machine the Yaci DevKit does not fit beside the other tests. We ran `just build-on-chain test-on-chain test-off-chain test-frontend test-keeper` locally and left the devnet to CI ([README, "Verification"](README.md)).

Suggestion: split the top-level `test` into a fast `test` and a `test-devnet`, as the folders already are.

## Yaci devnet

### 11. A moving chain is not a ready chain

What happened: the readiness script saw HTTP 200 and a growing tip while the faucet still returned HTTP 500 for its first top-ups on slow machines. The wait now insists that one real faucet call succeeds ([`devnet/scripts/devnet-test.sh:150-170`](devnet/scripts/devnet-test.sh)). Fund-then-wait helpers in [`off-chain/test/devnet-env.ts:150-175`](off-chain/test/devnet-env.ts) retry with a growing pause and check that the funds arrived.

Suggestion: a `/ready` endpoint that is true only when the faucet can submit.

### 12. Parallel scenarios race on one faucet address

What happened: scenarios that shared a funding address spent the same change output twice. We fund wallets one at a time and wait for each (commits `059bcf9`, `93d1484`).

Suggestion: document that the faucet is single-lane.

### 13. Yaci's asset history has a different shape from Koios

What happened: Yaci lists a token's history as `mint_type` plus a signed `quantity`, in an order that differs from other indexers. Our first burn check assumed one shape and failed on the devnet. We now confirm a burn from the whole history whatever the order, and treat an unreadable history as "not burned" ([`off-chain/src/dao.ts:105-125`](off-chain/src/dao.ts); commits `0d3582c`, `8afd019`).

Suggestion: one documented shape for "history of a token" across Yaci, Blockfrost and Koios, or a Mesh method that hides the difference.

## Koios

### 14. An empty bearer token is refused

What happened: when the token is the empty string, Mesh's `KoiosProvider` still sends an `Authorization: Bearer` header, and Koios refuses it. Our `KoiosChain` removes the header when no token is set ([`off-chain/src/node.ts:45-52`](off-chain/src/node.ts)). It reaches into the provider's axios instance, so it is brittle.

Repro: `curl -H "Authorization: Bearer " https://preprod.koios.rest/api/v1/tip` answers HTTP 403; the same call with no header answers 200 (checked 11 Dec 2026).

Suggestion: in Mesh, send no header when the token is empty. In Koios, ignore an empty bearer.

### 15. Koios has no `blocks/latest`; the builders ask for it

What happened: the off-chain code reads the chain's time through the Blockfrost path `blocks/latest`. Koios names it `tip`. We translate it in two places ([`off-chain/src/node.ts:54-58`](off-chain/src/node.ts), [`frontend/src/chain/provider.ts:16-24`](frontend/src/chain/provider.ts)).

Suggestion: a Mesh `getTip()` that every provider implements.

### 16. Browsers cannot call Koios (no CORS header)

What happened: on 11 Dec 2026 a plain GET to `https://preprod.koios.rest/api/v1/tip` with an `Origin` header carries no `access-control-allow-origin`, while the OPTIONS preflight does, so a browser page cannot read it. We forward a small allow-list through the site's own `/api/koios` route and cache identical reads for eight seconds ([`frontend/api/koios/_forward.ts`](frontend/api/koios/_forward.ts), [`frontend/api/koios/[...path].ts`](frontend/api/koios/%5B...path%5D.ts)). The server adds its own token so the page never holds one.

Suggestion: send `access-control-allow-origin` on the GET responses too.

### 17. Some providers say an unregistered stake credential is active

What happened: some providers report a credential that was never registered as active (commit `68c87ce`), and others answer 404 for a missing account. We try the registration unless it is on record, and treat "already registered" as done ([`off-chain/src/deploy.ts:195-210`](off-chain/src/deploy.ts); commits `68c87ce`, `fbffcf1`).

Suggestion: a stable answer for "is this credential registered", the same across providers.

## MeshJS

### 18. The wallet caches UTxOs for ten seconds

What happened: since Mesh 1.9.2, `MeshWallet` reads UTxOs through a shared cache for 10 s, and a submit clears that cache only when the wallet and the contract builders share one provider object. Otherwise a transaction built right after another spends something already spent ("Unknown transaction input"). Fix: one shared provider ([`off-chain/src/node.ts:200-225`](off-chain/src/node.ts)), and test helpers that call `clearVolatile` after each send ([`off-chain/test/devnet-env.ts:163,174`](off-chain/test/devnet-env.ts), [`off-chain/test/sim.ts:105`](off-chain/test/sim.ts)). It is also written at the top of [`off-chain/Justfile`](off-chain/Justfile).

Suggestion: invalidate on submit for any wallet over the same fetcher, or throw when a wallet and a builder do not share one.

### 19. Validity bounds that expire before the block is mined

What happened: a transaction with an upper bound can pass its bound before it is mined, because a block can be a minute behind the local clock. We start from the later of the chain's last block and the local clock, use minutes of lifetime on public networks, and require the answer window and the draft phase to be at least three dispute windows ([`off-chain/src/context.ts:14-70`](off-chain/src/context.ts)). A cancel that used too short a window had its bound unreadable by the node and was fixed separately (commit `4b15fbd`).

Suggestion: a Mesh helper that gives a safe lifetime for the network and says when it is too short.

### 20. Failed submissions hide their cause

What happened: a refused transaction came back as a generic error and the useful reason sat several errors deep. The devnet harness now prints the whole cause chain ([`off-chain/test/devnet-env.ts` `describeError`](off-chain/test/devnet-env.ts), commit `c215d6d`). In the app, `explain` turns the common ones into plain words ([`frontend/src/chain/tx.ts`](frontend/src/chain/tx.ts)).

Suggestion: keep `cause` on every wrapped error, and surface the node's own message first.

## What worked well

- Reading the library's real validators inside our own Aiken tests, on the same transaction as ours ([`compose.test.ak`](on-chain/lib/standing_answer/compose.test.ak)). It caught mismatches a mock would not.
- Withdraw-zero and `authorization.is_authorized` as a plain way to let a script act as a signer.
- Reference scripts, which brought the dispute transaction under the size limit.
