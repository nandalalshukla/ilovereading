import { Buffer } from 'node:buffer';
import { createHash } from 'node:crypto';

const filler = Buffer.from('28BF4E5E4E758A4164004E56FFFA01082E2E00B6D0683E802F0CA9FE6453697A', 'hex');
const md5 = (...parts) => createHash('md5').update(Buffer.concat(parts)).digest();
const pad = (password) => Buffer.concat([Buffer.from(password, 'latin1'), filler]).subarray(0, 32);

// OpenSSL 3 no longer enables RC4, and the PDF 1.4 handler needs it.
function rc4(key, data) {
  const state = Uint8Array.from({ length: 256 }, (_, index) => index);
  for (let i = 0, j = 0; i < 256; i += 1) {
    j = (j + state[i] + key[i % key.length]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
  }
  let i = 0;
  let j = 0;
  return Buffer.from(data.map((byte) => {
    i = (i + 1) & 255;
    j = (j + state[i]) & 255;
    [state[i], state[j]] = [state[j], state[i]];
    return byte ^ state[(state[i] + state[j]) & 255];
  }));
}

const rounds = (key, data) => Array.from({ length: 20 }, (_, round) => round)
  .reduce((value, round) => rc4(key.map((byte) => byte ^ round), value), data);
const stretch = (digest) => Array.from({ length: 50 }).reduce((value) => md5(value), digest);

/** Standard security handler, revision 3, 128-bit. A fixed file ID keeps the bytes reproducible. */
export function standardSecurity(userPassword, ownerPassword) {
  const id = md5(Buffer.from('offline-reader password fixture'));
  const permissions = -4;
  const permissionBytes = Buffer.alloc(4);
  permissionBytes.writeInt32LE(permissions);
  const owner = rounds(stretch(md5(pad(ownerPassword))), pad(userPassword));
  const key = stretch(md5(pad(userPassword), owner, permissionBytes, id));
  const user = Buffer.concat([rounds(key, md5(filler, id)), Buffer.alloc(16)]);
  return {
    id: id.toString('hex'),
    dictionary: `<< /Filter /Standard /V 2 /R 3 /Length 128 /P ${permissions} /O <${owner.toString('hex')}> /U <${user.toString('hex')}> >>`,
    encrypt(data, objectNumber) {
      const suffix = Buffer.from([objectNumber & 255, (objectNumber >> 8) & 255, (objectNumber >> 16) & 255, 0, 0]);
      return rc4(md5(key, suffix), data);
    },
  };
}
