import { Buffer } from "buffer";
import { pbkdf2Sync } from "pbkdf2";

// The small part of Node's crypto that the Cardano libraries use, on top of the
// browser's own random source.
export const randomBytes = (n: number) => Buffer.from(globalThis.crypto.getRandomValues(new Uint8Array(n)));
export const randomFillSync = <T extends ArrayBufferView>(view: T): T => {
  globalThis.crypto.getRandomValues(new Uint8Array(view.buffer, view.byteOffset, view.byteLength));
  return view;
};
export { pbkdf2Sync };
export const webcrypto = globalThis.crypto;
export default { randomBytes, randomFillSync, pbkdf2Sync, webcrypto };
