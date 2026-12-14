import { describe, expect, it } from 'vitest'
import { cborEncode } from '@atproto/common'
import { P256Keypair, Secp256k1Keypair } from '@atproto/crypto'
import * as plc from '@did-plc/lib'
import {
  assertValidIncomingOp,
  MAX_AKA_ENTRIES,
  MAX_OP_BYTES,
  MAX_SERVICE_ENTRIES,
  MAX_VERIFICATION_METHOD_ENTRIES,
} from '../src/constraints.js'
import { ServerError } from '../src/error.js'

describe('operation constraints (Zu v0.4 capacity)', () => {
  const makeEntries = <T>(count: number, fn: (i: number) => T): T[] =>
    Array.from({ length: count }, (_, i) => fn(i))

  it('accepts 32 verificationMethods, 32 services, and 32 alsoKnownAs entries above 7,500 bytes', async () => {
    const rotation = await P256Keypair.create()
    const signers = await Promise.all(
      makeEntries(MAX_VERIFICATION_METHOD_ENTRIES, () =>
        Secp256k1Keypair.create(),
      ),
    )
    const verificationMethods = Object.fromEntries(
      signers.map((k, i) => [`zu-${String(i).padStart(8, 'a')}`, k.did()]),
    )
    const alsoKnownAs = makeEntries(
      MAX_AKA_ENTRIES,
      (i) => `zu://${'a'.repeat(180)}${i}.example.com`,
    )
    const services = Object.fromEntries(
      makeEntries(MAX_SERVICE_ENTRIES, (i) => [
        `c${i}`,
        {
          type: 'exchange',
          endpoint: `did:zu:${'a'.repeat(22)}${String(i + 20).slice(-2)}`,
        },
      ]),
    )

    const op = await plc.addSignature(
      {
        type: 'plc_operation',
        rotationKeys: [rotation.did()],
        verificationMethods,
        alsoKnownAs,
        services,
        prev: null,
      },
      rotation,
    )

    const byteLength = cborEncode(op).byteLength
    expect(byteLength).toBeGreaterThan(7500)
    expect(byteLength).toBeLessThanOrEqual(MAX_OP_BYTES)
    expect(() => assertValidIncomingOp(op)).not.toThrow()
  })

  it('rejects 33 verificationMethods, 33 services, or 33 alsoKnownAs entries', async () => {
    const rotation = await P256Keypair.create()
    const keyDid = rotation.did()
    const base = {
      type: 'plc_operation' as const,
      rotationKeys: [keyDid],
      verificationMethods: { zu: keyDid },
      alsoKnownAs: ['zu://alice.example.com'],
      services: {
        c0: { type: 'exchange', endpoint: 'did:zu:ewvi7nxzyoun6zhxrhs64oiz' },
      },
      prev: null,
    }

    const tooManyMethods = await plc.addSignature(
      {
        ...base,
        verificationMethods: Object.fromEntries(
          makeEntries(MAX_VERIFICATION_METHOD_ENTRIES + 1, (i) => [
            `k${i}`,
            keyDid,
          ]),
        ),
      },
      rotation,
    )
    expect(() => assertValidIncomingOp(tooManyMethods)).toThrowError(
      expect.objectContaining({
        status: 400,
        reason: 'invalid_verification_method',
      } satisfies Partial<ServerError>),
    )

    const tooManyServices = await plc.addSignature(
      {
        ...base,
        services: Object.fromEntries(
          makeEntries(MAX_SERVICE_ENTRIES + 1, (i) => [
            `c${i}`,
            { type: 'exchange', endpoint: 'did:zu:ewvi7nxzyoun6zhxrhs64oiz' },
          ]),
        ),
      },
      rotation,
    )
    expect(() => assertValidIncomingOp(tooManyServices)).toThrowError(
      expect.objectContaining({
        status: 400,
        reason: 'invalid_service',
      } satisfies Partial<ServerError>),
    )

    const tooManyAka = await plc.addSignature(
      {
        ...base,
        alsoKnownAs: makeEntries(
          MAX_AKA_ENTRIES + 1,
          (i) => `zu://u${i}.example.com`,
        ),
      },
      rotation,
    )
    expect(() => assertValidIncomingOp(tooManyAka)).toThrowError(
      expect.objectContaining({
        status: 400,
        reason: 'invalid_alias',
      } satisfies Partial<ServerError>),
    )
  })

  it('rejects operations larger than 65,536 bytes in DAG-CBOR encoding', async () => {
    const oversized = {
      type: 'plc_operation',
      rotationKeys: [],
      verificationMethods: {},
      alsoKnownAs: makeEntries(
        150,
        (i) => `zu://${'x'.repeat(450)}${i}.example.com`,
      ),
      services: {},
      prev: null,
      sig: 'a'.repeat(86),
    }

    expect(cborEncode(oversized).byteLength).toBeGreaterThan(MAX_OP_BYTES)
    expect(() => assertValidIncomingOp(oversized)).toThrowError(
      expect.objectContaining({
        status: 400,
        reason: 'operation_too_large',
      } satisfies Partial<ServerError>),
    )
  })
})
