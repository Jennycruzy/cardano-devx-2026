# Protocol specification

This folder holds the **specification** of cardano-devx-2026: what the protocol
does and why it is safe, written as plain text (Markdown) for people to read.
Nothing in it is executed or built.

Use it to design a change before writing validators, and to review changes
against: if the code and the spec disagree, one of them is wrong.

## Conventions

- One document per protocol or feature (e.g. `bet.md`). Add new ones next to
  it and list them below.
- Each document describes **actors**, **assets**, **validators** (parameters,
  datum, redeemer, and the rules they enforce), **transactions** (inputs,
  outputs, mint), and the **invariants** the protocol must keep.
- Keep the spec in step with the code: a pull request that changes a validator
  updates its spec in the same change.
- Formal, machine-checked specifications belong to the formal-methods
  component, not here. This folder is the human-readable source of intent.

## Documents

- [`answer.md`](answer.md): the bonded answer protocol: questions anyone can
  answer and challenge, settled by a DAO court.
- [`bet.md`](bet.md): a two-party wager that reads a question's final result.
- [`authority.md`](authority.md): `read_final` for any contract, and the
  authority credential that vouches for one result.
- [`protection.md`](protection.md): funds locked against a question's result,
  paid to one party or the other when it settles.
- [`costs.md`](costs.md): what each action costs on preprod: transaction size, fee,
  execution units, and the size of every script.
